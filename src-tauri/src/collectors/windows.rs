mod gpu;
use crate::core::ipc::{DiskRate, MemoryDetails, MetricState};
pub use gpu::GpuCounters;
use std::{collections::BTreeMap, ptr};
use windows_sys::Win32::{
    NetworkManagement::{
        IpHelper::{FreeMibTable, GetIfTable2, IF_TYPE_SOFTWARE_LOOPBACK, MIB_IF_TABLE2},
        Ndis::IfOperStatusUp,
    },
    System::Kernel::PROCESSOR_NUMBER,
    System::Performance::{
        PDH_CSTATUS_NEW_DATA, PDH_CSTATUS_VALID_DATA, PDH_FMT_COUNTERVALUE, PDH_FMT_DOUBLE,
        PDH_HCOUNTER, PdhAddEnglishCounterW, PdhCloseQuery, PdhCollectQueryData,
        PdhGetFormattedCounterValue, PdhOpenQueryW,
    },
    System::ProcessStatus::{K32GetPerformanceInfo, PERFORMANCE_INFORMATION},
    System::Threading::{
        GetActiveProcessorCount, GetActiveProcessorGroupCount, GetNumaProcessorNodeEx,
    },
};

struct CounterQuery {
    handle: usize,
    primed: bool,
}

impl CounterQuery {
    fn open() -> Option<Self> {
        let mut query = ptr::null_mut();
        if unsafe { PdhOpenQueryW(ptr::null(), 0, &mut query) } != 0 {
            return None;
        }
        Some(Self {
            handle: query.expose_provenance(),
            primed: false,
        })
    }

    fn add(&self, path: &str) -> Option<usize> {
        let path: Vec<_> = path.encode_utf16().chain([0]).collect();
        let mut counter: PDH_HCOUNTER = ptr::null_mut();
        let status = unsafe {
            PdhAddEnglishCounterW(
                ptr::with_exposed_provenance_mut(self.handle),
                path.as_ptr(),
                0,
                &mut counter,
            )
        };
        (status == 0).then(|| counter.expose_provenance())
    }

    fn collect(&mut self) -> MetricState {
        if unsafe { PdhCollectQueryData(ptr::with_exposed_provenance_mut(self.handle)) } != 0 {
            self.primed = false;
            MetricState::Unavailable
        } else if std::mem::replace(&mut self.primed, true) {
            MetricState::Ready
        } else {
            MetricState::Warming
        }
    }
}

impl Drop for CounterQuery {
    fn drop(&mut self) {
        unsafe {
            PdhCloseQuery(ptr::with_exposed_provenance_mut(self.handle));
        }
    }
}

fn counter_value(counter: usize) -> Option<f64> {
    let mut value = PDH_FMT_COUNTERVALUE::default();
    if unsafe {
        PdhGetFormattedCounterValue(
            ptr::with_exposed_provenance_mut(counter),
            PDH_FMT_DOUBLE,
            ptr::null_mut(),
            &mut value,
        )
    } != 0
        || !matches!(value.CStatus, PDH_CSTATUS_VALID_DATA | PDH_CSTATUS_NEW_DATA)
    {
        return None;
    }
    let result = unsafe { value.Anonymous.doubleValue };
    (result.is_finite() && result >= 0.0).then_some(result)
}

pub struct DiskCounters {
    query: CounterQuery,
    read: usize,
    write: usize,
    idle: Option<usize>,
}

impl DiskCounters {
    pub fn open() -> Option<Self> {
        let query = CounterQuery::open()?;
        let read = query.add(r"\PhysicalDisk(_Total)\Disk Read Bytes/sec")?;
        let write = query.add(r"\PhysicalDisk(_Total)\Disk Write Bytes/sec")?;
        let idle = query.add(r"\PhysicalDisk(_Total)\% Idle Time");
        Some(Self {
            query,
            read,
            write,
            idle,
        })
    }

    pub fn sample(&mut self) -> (MetricState, Option<DiskRate>) {
        let state = self.query.collect();
        if !matches!(state, MetricState::Ready) {
            return (state, None);
        }
        match counter_value(self.read).zip(counter_value(self.write)) {
            Some((read_bytes_per_second, write_bytes_per_second)) => (
                state,
                Some(DiskRate {
                    read_bytes_per_second,
                    write_bytes_per_second,
                    busy_percent: self.idle.and_then(cpu_percent).map(|idle| 100.0 - idle),
                }),
            ),
            None => (MetricState::Unavailable, None),
        }
    }
}

pub struct CpuCounters {
    query: CounterQuery,
    total: usize,
    cores: Vec<Option<usize>>,
    frequency: Option<usize>,
}

impl CpuCounters {
    pub fn open() -> Option<Self> {
        let query = CounterQuery::open()?;
        let total = query.add(r"\Processor Information(_Total)\% Processor Time")?;
        let mut cores = Vec::new();
        let mut node_offsets = BTreeMap::new();
        for group in 0..unsafe { GetActiveProcessorGroupCount() } {
            for core in 0..unsafe { GetActiveProcessorCount(group) } {
                let processor = PROCESSOR_NUMBER {
                    Group: group,
                    Number: core as u8,
                    Reserved: 0,
                };
                let mut node = 0;
                if unsafe { GetNumaProcessorNodeEx(&processor, &mut node) } == 0 {
                    cores.push(None);
                    continue;
                }
                let index = node_offsets.entry(node).or_insert(0u32);
                cores.push(query.add(&format!(
                    r"\Processor Information({node},{index})\% Processor Time"
                )));
                *index += 1;
            }
        }
        let frequency = query.add(r"\Processor Information(_Total)\Processor Frequency");
        Some(Self {
            query,
            total,
            cores,
            frequency,
        })
    }

    pub fn frequency_mhz(&self) -> Option<u32> {
        self.frequency
            .and_then(counter_value)
            .filter(|value| *value > 0.0)
            .map(|value| value.round() as u32)
    }

    pub fn sample(&mut self) -> (MetricState, Option<f64>, Vec<Option<f64>>) {
        let state = self.query.collect();
        if !matches!(state, MetricState::Ready) {
            return (state, None, Vec::new());
        }
        let total = cpu_percent(self.total);
        let cores = self
            .cores
            .iter()
            .map(|counter| counter.and_then(cpu_percent))
            .collect();
        (
            if total.is_some() {
                state
            } else {
                MetricState::Unavailable
            },
            total,
            cores,
        )
    }
}

fn cpu_percent(counter: usize) -> Option<f64> {
    counter_value(counter).filter(|percentage| *percentage <= 100.0)
}

pub struct NetworkCounters {
    pub name: String,
    pub received: u64,
    pub sent: u64,
    pub hardware: bool,
    pub link_mbps: Option<u32>,
}

struct NetworkTable(*mut MIB_IF_TABLE2);

impl Drop for NetworkTable {
    fn drop(&mut self) {
        unsafe {
            FreeMibTable(self.0.cast());
        }
    }
}

pub fn network_counters() -> Option<BTreeMap<u64, NetworkCounters>> {
    const HARDWARE: u8 = 1;
    const FILTER: u8 = 1 << 1;
    const ENDPOINT: u8 = 1 << 7;
    let mut table = ptr::null_mut();
    if unsafe { GetIfTable2(&mut table) } != 0 || table.is_null() {
        return None;
    }
    let table = NetworkTable(table);
    let count = unsafe { (*table.0).NumEntries } as usize;
    let start = unsafe { ptr::addr_of!((*table.0).Table).cast() };
    let rows: &[windows_sys::Win32::NetworkManagement::IpHelper::MIB_IF_ROW2] =
        unsafe { std::slice::from_raw_parts(start, count) };
    Some(
        rows.iter()
            .filter(|row| {
                row.OperStatus == IfOperStatusUp
                    && row.Type != IF_TYPE_SOFTWARE_LOOPBACK
                    && row.InterfaceAndOperStatusFlags._bitfield & (FILTER | ENDPOINT) == 0
            })
            .map(|row| {
                let alias_length = row
                    .Alias
                    .iter()
                    .position(|&character| character == 0)
                    .unwrap_or(row.Alias.len());
                let name = if alias_length == 0 {
                    format!("接口 {}", row.InterfaceIndex)
                } else {
                    String::from_utf16_lossy(&row.Alias[..alias_length])
                };
                (
                    unsafe { row.InterfaceLuid.Value },
                    NetworkCounters {
                        name,
                        received: row.InOctets,
                        sent: row.OutOctets,
                        hardware: row.InterfaceAndOperStatusFlags._bitfield & HARDWARE != 0,
                        link_mbps: (1_000_000..u64::MAX)
                            .contains(&row.ReceiveLinkSpeed)
                            .then(|| u32::try_from(row.ReceiveLinkSpeed / 1_000_000).ok())
                            .flatten(),
                    },
                )
            })
            .collect(),
    )
}

pub fn memory_details() -> Option<MemoryDetails> {
    let mut info = PERFORMANCE_INFORMATION::default();
    if unsafe { K32GetPerformanceInfo(&mut info, size_of::<PERFORMANCE_INFORMATION>() as u32) } == 0
    {
        return None;
    }
    let mib = |pages: usize| (pages.saturating_mul(info.PageSize) >> 20) as u32;
    Some(MemoryDetails {
        cached_mib: mib(info.SystemCache),
        committed_mib: mib(info.CommitTotal),
        commit_limit_mib: mib(info.CommitLimit),
    })
}
