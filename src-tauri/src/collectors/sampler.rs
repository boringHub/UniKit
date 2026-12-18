use super::{MIN_SAMPLE_INTERVAL, PerformanceMonitor, SampleOptions};
use crate::core::ipc::{
    CardId, OverviewCards, PerformanceAction, PerformanceSample, PerformanceSnapshot,
};
use std::{
    sync::{Arc, Mutex},
    thread::{self, JoinHandle},
    time::{Duration, Instant},
};

const BACKGROUND_SECONDS: u8 = 5;

#[derive(Default)]
struct Schedule {
    cards: OverviewCards,
    overview: bool,
    window_visible: bool,
    paused: bool,
    refresh: bool,
    stopped: bool,
    latest: Option<PerformanceSample>,
}

impl Schedule {
    fn foreground(&self) -> bool {
        self.overview && self.window_visible
    }

    fn options(&self) -> Option<SampleOptions> {
        if self.paused
            || !self
                .cards
                .items
                .iter()
                .any(|card| card.visible && card.id != CardId::Device)
        {
            return None;
        }
        let interval = self.cards.interval_seconds;
        Some(SampleOptions {
            interval_seconds: if self.foreground() {
                interval
            } else {
                interval.max(BACKGROUND_SECONDS)
            },
            gpu: self
                .cards
                .items
                .iter()
                .any(|card| card.visible && card.id == CardId::Gpu),
        })
    }

    fn apply(&mut self, action: PerformanceAction) {
        match action {
            PerformanceAction::Foreground => self.overview = true,
            PerformanceAction::Background => self.overview = false,
            PerformanceAction::Pause => self.paused = true,
            PerformanceAction::Resume => {
                self.paused = false;
                self.refresh = true;
            }
            PerformanceAction::Refresh => self.refresh = true,
        }
    }

    fn wait(&self, options: &SampleOptions, elapsed: Duration) -> Duration {
        // Prime differential counters promptly even if the user selected a long interval.
        let warming =
            self.foreground() && self.latest.as_ref().is_some_and(|s| s.history.len() == 1);
        let interval = if self.refresh || warming {
            MIN_SAMPLE_INTERVAL
        } else {
            Duration::from_secs(options.interval_seconds.into())
        };
        interval.saturating_sub(elapsed)
    }
}

pub struct Sampler {
    schedule: Arc<Mutex<Schedule>>,
    pub monitor: Arc<Mutex<PerformanceMonitor>>,
    worker: JoinHandle<()>,
}

impl Sampler {
    pub fn start(
        cards: OverviewCards,
        notify: impl Fn() + Send + 'static,
    ) -> std::io::Result<Self> {
        let schedule = Arc::new(Mutex::new(Schedule {
            cards,
            window_visible: true,
            ..Default::default()
        }));
        let monitor = Arc::new(Mutex::new(PerformanceMonitor::default()));
        let control = Arc::clone(&schedule);
        let collector = Arc::clone(&monitor);
        let worker = thread::Builder::new()
            .name("unikit-sampler".into())
            .spawn(move || {
                let mut last = None::<Instant>;
                loop {
                    let mut state = control.lock().unwrap();
                    if state.stopped {
                        break;
                    }
                    let Some(options) = state.options() else {
                        drop(state);
                        thread::park();
                        continue;
                    };
                    let wait =
                        state.wait(&options, last.map_or(Duration::MAX, |time| time.elapsed()));
                    if !wait.is_zero() {
                        drop(state);
                        thread::park_timeout(wait);
                        continue;
                    }
                    state.refresh = false;
                    drop(state);

                    // Do not hold the control/cache lock while calling Windows counters.
                    let sample = {
                        let mut monitor = collector.lock().unwrap();
                        let sample = monitor.sample(options);
                        last = monitor.last_sample.as_ref().map(|(time, _)| *time);
                        sample
                    };
                    let mut state = control.lock().unwrap();
                    state.latest = Some(sample);
                    let publish = !state.stopped && state.foreground() && state.options().is_some();
                    drop(state);
                    if publish {
                        notify();
                    }
                }
            })?;
        Ok(Self {
            schedule,
            monitor,
            worker,
        })
    }

    fn update(&self, change: impl FnOnce(&mut Schedule)) {
        change(&mut self.schedule.lock().unwrap());
        self.worker.thread().unpark();
    }

    pub fn set_cards(&self, cards: OverviewCards) {
        self.update(|state| {
            let previous_gpu = state.options().map(|o| o.gpu);
            state.cards = cards;
            if state.options().is_some_and(|o| Some(o.gpu) != previous_gpu) {
                state.refresh = true;
            }
        });
    }

    pub fn set_window_visible(&self, visible: bool) {
        self.update(|state| state.window_visible = visible);
    }

    pub fn control(&self, action: PerformanceAction) {
        self.update(|state| state.apply(action));
    }

    pub fn snapshot(&self) -> Option<PerformanceSnapshot> {
        let state = self.schedule.lock().ok()?;
        (!self.worker.is_finished()).then(|| PerformanceSnapshot {
            paused: state.paused,
            sample: state.latest.clone(),
        })
    }

    pub fn stop(&self) {
        self.update(|state| state.stopped = true);
    }
}

impl Drop for Sampler {
    fn drop(&mut self) {
        self.stop();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn worker_collects_without_page_requests_and_keeps_the_snapshot_when_paused() {
        let mut cards = OverviewCards::default();
        for card in &mut cards.items {
            card.visible = card.id == CardId::Memory;
        }
        let (tx, rx) = std::sync::mpsc::channel();
        let sampler = Sampler::start(cards, move || {
            let _ = tx.send(());
        })
        .unwrap();
        sampler.control(PerformanceAction::Foreground);
        rx.recv_timeout(Duration::from_secs(10)).unwrap();
        rx.recv_timeout(Duration::from_secs(10)).unwrap();
        sampler.control(PerformanceAction::Pause);
        sampler.control(PerformanceAction::Background);
        let frozen = sampler.snapshot().unwrap();
        assert!(frozen.paused);
        let sample = frozen.sample.unwrap();
        assert!(sample.history.len() >= 2);
        let analysis = sampler.monitor.lock().unwrap().analysis().unwrap();
        assert_eq!(analysis.sampled_at, sample.sampled_at);
        sampler.stop();
        assert_eq!(
            rx.recv_timeout(Duration::from_secs(5)),
            Err(std::sync::mpsc::RecvTimeoutError::Disconnected)
        );
    }

    #[test]
    fn backgrounds_only_when_leaving_the_overview_or_hiding_the_window() {
        let mut state = Schedule {
            window_visible: true,
            ..Default::default()
        };
        for seconds in [1, 2, 5, 10, 30] {
            state.cards.interval_seconds = seconds;
            state.apply(PerformanceAction::Foreground);
            assert_eq!(state.options().unwrap().interval_seconds, seconds);
            state.window_visible = false;
            assert_eq!(state.options().unwrap().interval_seconds, seconds.max(5));
            state.apply(PerformanceAction::Background);
            state.window_visible = true;
            assert_eq!(state.options().unwrap().interval_seconds, seconds.max(5));
        }
    }

    #[test]
    fn foreground_refresh_and_layout_do_not_override_pause_or_hidden_cards() {
        let mut state = Schedule::default();
        state.apply(PerformanceAction::Pause);
        state.apply(PerformanceAction::Background);
        state.apply(PerformanceAction::Foreground);
        state.apply(PerformanceAction::Refresh);
        assert!(state.options().is_none());
        state.apply(PerformanceAction::Resume);
        assert!(state.options().unwrap().gpu);
        for card in &mut state.cards.items {
            card.visible = card.id == CardId::Device;
        }
        assert!(state.options().is_none());
        state.cards.items[0].visible = true;
        assert!(!state.options().unwrap().gpu);
    }

    #[test]
    fn wakeups_recalculate_remaining_time_without_duplicate_samples() {
        let mut state = Schedule {
            window_visible: true,
            ..Default::default()
        };
        let remaining =
            |state: &Schedule, ms| state.wait(&state.options().unwrap(), Duration::from_millis(ms));
        assert_eq!(remaining(&state, 3000), Duration::from_secs(2));
        state.apply(PerformanceAction::Foreground);
        assert_eq!(remaining(&state, 3000), Duration::ZERO);
        state.cards.interval_seconds = 30;
        state.apply(PerformanceAction::Refresh);
        assert_eq!(remaining(&state, 250), Duration::from_millis(750));
    }
}
