mod sampler;
mod windows;

pub use sampler::Sampler;

use crate::core::{
    ipc::{
        AdapterReading, Capacity, ComputerOverview, DriveInfo, MetricState, PerformancePoint,
        PerformanceSample, ProcessorInfo, TrafficRate,
    },
    now_ms,
};
use std::{
    collections::{BTreeMap, VecDeque},
    time::{Duration, Instant},
};
use sysinfo::{CpuRefreshKind, DiskKind, DiskRefreshKind, Disks, MemoryRefreshKind, System};
use windows::{CpuCounters, DiskCounters, GpuCounters, NetworkCounters, network_counters};

const CARD_WINDOW: Duration = Duration::from_secs(60);
const HISTORY_WINDOW: Duration = Duration::from_secs(15 * 60);
fn max_gap(interval: u8) -> Duration {
    Duration::from_secs((u64::from(interval) * 2 + 5).max(15))
}
const MIN_SAMPLE_INTERVAL: Duration = Duration::from_secs(1);

struct SampleOptions {
    interval_seconds: u8,
    gpu: bool,
}

pub fn computer_overview() -> ComputerOverview {
    let mut system = System::new();
    system.refresh_cpu_list(CpuRefreshKind::nothing());

    let processor = system.cpus().first().map(|cpu| {
        let model = cpu.brand().trim();
        ProcessorInfo {
            model: (!model.is_empty()).then(|| model.to_owned()),
            logical_processors: system.cpus().len() as u32,
            physical_cores: System::physical_core_count().map(|count| count as u32),
        }
    });
    let disks = Disks::new_with_refreshed_list_specifics(
        DiskRefreshKind::nothing().with_storage().with_kind(),
    );
    let mut drives: Vec<_> = disks
        .list()
        .iter()
        .filter(|disk| !disk.is_removable() && disk.total_space() > 0)
        .map(|disk| DriveInfo {
            mount_point: disk.mount_point().to_string_lossy().into_owned(),
            kind: match disk.kind() {
                DiskKind::HDD => Some("HDD".into()),
                DiskKind::SSD => Some("SSD".into()),
                _ => None,
            },
            capacity: Capacity {
                total_bytes: disk.total_space(),
                available_bytes: disk.available_space(),
            },
        })
        .collect();
    drives.sort_unstable_by(|left, right| left.mount_point.cmp(&right.mount_point));
    drives.dedup_by(|left, right| left.mount_point == right.mount_point);

    ComputerOverview {
        device_name: System::host_name(),
        os_version: System::long_os_version().or_else(System::os_version),
        processor,
        drives,
        uptime_seconds: System::uptime(),
        sampled_at: now_ms(),
    }
}

#[derive(Default)]
pub struct PerformanceMonitor {
    system: System,
    cpu: Option<CpuCounters>,
    gpu: Option<(Instant, GpuCounters)>,
    interval: u8,
    disks: Option<DiskCounters>,
    network: BTreeMap<u64, NetworkCounters>,
    network_time: Option<Instant>,
    history: VecDeque<(Instant, PerformancePoint)>,
    last_sample: Option<(Instant, PerformanceSample)>,
}

impl PerformanceMonitor {
    fn points(&self, end: Instant, window: Duration) -> Vec<PerformancePoint> {
        self.history
            .iter()
            .skip_while(|(time, _)| end.duration_since(*time) > window)
            .map(|(time, point)| PerformancePoint {
                age_ms: end.duration_since(*time).as_millis() as u32,
                ..point.clone()
            })
            .collect()
    }

    pub fn analysis(&self) -> Option<PerformanceSample> {
        let (end, sample) = self.last_sample.as_ref()?;
        Some(PerformanceSample {
            history: self.points(*end, HISTORY_WINDOW),
            ..sample.clone()
        })
    }

    fn sample(&mut self, options: SampleOptions) -> PerformanceSample {
        let instant = Instant::now();
        let sampled_at = now_ms();
        if let Some((last_instant, last)) = &self.last_sample {
            let elapsed = instant.duration_since(*last_instant);
            let wall_ms = sampled_at.saturating_sub(last.sampled_at);
            let gap = max_gap(self.interval.max(options.interval_seconds));
            if elapsed > gap || !(0..=gap.as_millis() as i64).contains(&wall_ms) {
                *self = Self::default();
            } else if elapsed < MIN_SAMPLE_INTERVAL {
                return last.clone();
            }
        }

        let rate_interval = self.interval.max(options.interval_seconds);
        self.interval = options.interval_seconds;
        if self.cpu.is_none() {
            self.cpu = CpuCounters::open();
        }
        let (cpu_state, cpu_percent, logical_processor_usage) = self.cpu.as_mut().map_or(
            (MetricState::Unavailable, None, Vec::new()),
            CpuCounters::sample,
        );
        let frequency_mhz = self.cpu.as_ref().and_then(CpuCounters::frequency_mhz);
        let (gpu_state, gpus) = if options.gpu {
            let (started, counters) = self
                .gpu
                .get_or_insert_with(|| (instant, GpuCounters::open()));
            if started.elapsed() >= Duration::from_secs(300) {
                counters.refresh();
                *started = instant;
            }
            counters.sample()
        } else {
            self.gpu = None;
            (MetricState::Unavailable, Vec::new())
        };
        let gpu_percent = gpus
            .iter()
            .filter_map(|device| device.load)
            .reduce(f64::max);

        self.system
            .refresh_memory_specifics(MemoryRefreshKind::nothing().with_ram());
        let total_bytes = self.system.total_memory();
        let memory = (total_bytes > 0).then(|| Capacity {
            total_bytes,
            available_bytes: self.system.available_memory().min(total_bytes),
        });
        let memory_percent = memory.as_ref().map(|capacity| {
            100.0 * (capacity.total_bytes - capacity.available_bytes) as f64
                / capacity.total_bytes as f64
        });

        if self.disks.is_none() {
            self.disks = DiskCounters::open();
        }
        let (disk_state, disk) = self
            .disks
            .as_mut()
            .map_or((MetricState::Unavailable, None), DiskCounters::sample);
        let (adapters, traffic) = self.network_sample(rate_interval);
        self.history
            .retain(|(time, _)| instant.duration_since(*time) <= HISTORY_WINDOW);
        self.history.push_back((
            instant,
            PerformancePoint {
                age_ms: 0,
                cpu_percent,
                gpu_percent,
                memory_percent,
                disk,
                traffic,
            },
        ));
        let history = self.points(instant, CARD_WINDOW);
        let sample = PerformanceSample {
            sampled_at,
            cpu_state,
            frequency_mhz,
            gpu_state,
            gpus,
            memory_details: windows::memory_details(),
            logical_processor_usage,
            memory,
            disk_state,
            adapters,
            history,
        };
        self.last_sample = Some((instant, sample.clone()));
        sample
    }

    fn network_sample(
        &mut self,
        rate_interval: u8,
    ) -> (Option<Vec<AdapterReading>>, Option<TrafficRate>) {
        let Some(current) = network_counters() else {
            self.network.clear();
            self.network_time = None;
            return (None, None);
        };
        let elapsed = self
            .network_time
            .replace(Instant::now())
            .map(|time| time.elapsed().as_secs_f64());
        let mut adapters = Vec::with_capacity(current.len());
        let included = selected_interfaces(&current);
        let mut aggregate = (!included.is_empty()
            && included == selected_interfaces(&self.network))
        .then(TrafficRate::default);
        for (id, sample) in &current {
            let rate = self
                .network
                .get(id)
                .zip(elapsed)
                .and_then(|(before, seconds)| {
                    traffic_rate(
                        (before.received, before.sent),
                        (sample.received, sample.sent),
                        seconds,
                        rate_interval,
                    )
                });
            if included.contains(id) {
                aggregate = aggregate.zip(rate).map(|(total, rate)| TrafficRate {
                    receive_bytes_per_second: total.receive_bytes_per_second
                        + rate.receive_bytes_per_second,
                    send_bytes_per_second: total.send_bytes_per_second + rate.send_bytes_per_second,
                });
            }
            adapters.push(AdapterReading {
                id: id.to_string(),
                name: sample.name.clone(),
                included: included.contains(id),
                link_mbps: sample.link_mbps,
                rate,
            });
        }
        self.network = current;
        adapters.sort_unstable_by(|left, right| {
            right
                .included
                .cmp(&left.included)
                .then_with(|| left.name.cmp(&right.name))
                .then_with(|| left.id.cmp(&right.id))
        });
        (Some(adapters), aggregate)
    }
}

fn selected_interfaces(interfaces: &BTreeMap<u64, NetworkCounters>) -> Vec<u64> {
    let physical: Vec<_> = interfaces
        .iter()
        .filter(|(_, counters)| counters.hardware)
        .map(|(id, _)| *id)
        .collect();
    if !physical.is_empty() {
        return physical;
    }
    interfaces
        .iter()
        .max_by_key(|(_, counters)| counters.received.saturating_add(counters.sent))
        .map(|(id, _)| *id)
        .into_iter()
        .collect()
}

fn traffic_rate(
    before: (u64, u64),
    after: (u64, u64),
    seconds: f64,
    interval: u8,
) -> Option<TrafficRate> {
    if !(MIN_SAMPLE_INTERVAL.as_secs_f64() / 2.0..=max_gap(interval).as_secs_f64())
        .contains(&seconds)
    {
        return None;
    }
    Some(TrafficRate {
        receive_bytes_per_second: after.0.checked_sub(before.0)? as f64 / seconds,
        send_bytes_per_second: after.1.checked_sub(before.1)? as f64 / seconds,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn network_rate_uses_elapsed_seconds_and_discards_resets_and_gaps() {
        let rate = traffic_rate((100, 200), (600, 300), 5.0, 5).unwrap();
        assert_eq!(rate.receive_bytes_per_second, 100.0);
        assert_eq!(rate.send_bytes_per_second, 20.0);
        assert!(traffic_rate((100, 200), (90, 300), 5.0, 5).is_none());
        assert!(traffic_rate((100, 200), (600, 300), 16.0, 5).is_none());
        assert!(traffic_rate((100, 200), (600, 300), 30.1, 30).is_some());
        assert!(traffic_rate((100, 200), (600, 300), 0.0, 5).is_none());
        assert_eq!(
            traffic_rate((100, 200), (100, 200), 5.0, 5)
                .unwrap()
                .receive_bytes_per_second,
            0.0
        );
    }

    #[test]
    fn analysis_reads_a_longer_window_without_sampling() {
        let mut monitor = PerformanceMonitor::default();
        assert!(monitor.analysis().is_none());
        let sample = monitor.sample(SampleOptions {
            interval_seconds: 1,
            gpu: false,
        });
        let (end, point) = monitor.history.back().unwrap().clone();
        for seconds in [60, 61, 900, 901] {
            monitor
                .history
                .push_front((end - Duration::from_secs(seconds), point.clone()));
        }
        let analysis = monitor.analysis().unwrap();
        assert_eq!(analysis.sampled_at, sample.sampled_at);
        assert_eq!(
            analysis
                .history
                .iter()
                .map(|point| point.age_ms)
                .collect::<Vec<_>>(),
            [900000, 61000, 60000, 0]
        );
        assert_eq!(monitor.points(end, CARD_WINDOW).len(), 2);
    }

    #[test]
    fn first_sample_does_not_report_fake_cpu_or_io_values() {
        let mut monitor = PerformanceMonitor::default();
        let first = monitor.sample(SampleOptions {
            interval_seconds: 5,
            gpu: true,
        });
        assert!(first.logical_processor_usage.is_empty());
        let point = first.history.last().unwrap();
        assert!(point.cpu_percent.is_none());
        assert!(point.gpu_percent.is_none());
        assert!(point.disk.is_none());
        assert!(point.traffic.is_none());
    }

    #[test]
    fn avoids_counting_virtual_links_twice() {
        let interface = |hardware, received| NetworkCounters {
            name: String::new(),
            received,
            sent: 0,
            hardware,
            link_mbps: None,
        };
        let mut counters = BTreeMap::from([(1, interface(false, 400)), (2, interface(false, 80))]);
        assert_eq!(selected_interfaces(&counters), vec![1]);
        counters.insert(3, interface(true, 30));
        assert_eq!(selected_interfaces(&counters), vec![3]);
    }
}
