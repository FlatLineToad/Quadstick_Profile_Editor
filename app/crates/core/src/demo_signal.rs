//! The demo signal of the simulated controller (`--simulated`).
//!
//! With nobody blowing, the simulator sends pressure 0 and the app window shows nothing. With
//! `--simulated` a thread is launched that moves the sensors' pressure the way a
//! person would, so the pressure bars and the controller drawing light up:
//!
//! - **a puff on the centre tube (`PS2`)**, from 0 to 1.2 kPa every 4 s, with a smooth ramp;
//! - **a slow sip on the left tube (`PS1`)**, from 0 to −0.6 kPa every 7 s;
//! - **a soft sip on the right tube (`PS3`)**, to −0.3 kPa every 7 s, while the left one rests (two mouthpiece tubes
//!   sipping at once would be a combination);
//! - **a soft puff on the side tube (`PS4`)**, to 0.4 kPa every 14 s: soft, because a hard and long one there is the
//!   slot gesture on the real controller;
//! - **the lip**, to 60 % of its travel every 7 s.
//!
//! The right and side tubes and the lip only show on a board that has them (`--board rev05b`): on the rev04b the
//! simulator sends them at 0.
//!
//! [`demo_pressure`] and [`demo_lip`] are the signal, pure functions of time (tested without threads). [`DemoSignal`]
//! is the thread that applies it to the [`Simulator`]; it stops with [`DemoSignal::stop`] or when dropped.

use std::io;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use simulator::Simulator;

/// How often the centre tube's puff repeats.
pub const PUFF_PERIOD_MS: u64 = 4_000;
/// Peak puff pressure, in kPa (60 % of the 2 kPa full scale of the rev04b: it exceeds the default
/// hard threshold, 40 %, without reaching the maximum, 70 %).
pub const PUFF_KPA: f32 = 1.2;
/// How often the left tube's sip repeats.
pub const SIP_PERIOD_MS: u64 = 7_000;
/// Peak sip pressure, in kPa (negative: it is a sip; 30 % of full scale, between the
/// soft threshold, 8 %, and the hard one, 40 %).
pub const SIP_KPA: f32 = -0.6;

/// Peak sip of the right tube (`PS3`), in kPa: 15 % of full scale, soft (between 8 % and 40 %).
pub const RIGHT_SIP_KPA: f32 = -0.3;
/// Peak puff of the side tube (`PS4`), in kPa: 20 % of full scale, soft.
pub const SIDE_PUFF_KPA: f32 = 0.4;
/// How often the side tube's puff repeats.
pub const SIDE_PERIOD_MS: u64 = 14_000;
/// Highest lip position (0 to 1 of its travel).
pub const LIP_POSITION: f32 = 0.6;
/// How often the lip moves.
pub const LIP_PERIOD_MS: u64 = 7_000;

/// The lip position, from 0 to 1, `t_ms` milliseconds after starting. It repeats every 7 s.
pub fn demo_lip(t_ms: u64) -> f32 {
    LIP_POSITION * LIP.level(t_ms % LIP_PERIOD_MS)
}

/// How often the thread sets the new pressure (about 30 Hz: the interface does not paint more).
pub const UPDATE_PERIOD: Duration = Duration::from_millis(33);

/// The four stages of a gesture, in ms from the start of its period: it begins at `start`,
/// rises for `rise`, holds `plateau` and falls for `fall`; the rest of the period, rest.
struct Gesture {
    start: u64,
    rise: u64,
    plateau: u64,
    fall: u64,
}

impl Gesture {
    /// How much of the maximum there is (0 to 1) `phase` ms after the start of the period. The ramps
    /// are smoothed cosine (no corners: the speed is 0 at the start and at the end).
    fn level(&self, phase: u64) -> f32 {
        let Some(t) = phase.checked_sub(self.start) else {
            return 0.0;
        };
        if t < self.rise {
            soft(t as f32 / self.rise as f32)
        } else if t < self.rise + self.plateau {
            1.0
        } else if t < self.rise + self.plateau + self.fall {
            let falling = t - self.rise - self.plateau;
            1.0 - soft(falling as f32 / self.fall as f32)
        } else {
            0.0
        }
    }
}

/// From 0 to 1 with slope 0 at both ends.
fn soft(x: f32) -> f32 {
    0.5 - 0.5 * (std::f32::consts::PI * x.clamp(0.0, 1.0)).cos()
}

/// The puff: rises for 1 s, holds 0.8 s, falls for 1 s and rests 1.2 s.
const PUFF: Gesture = Gesture {
    start: 0,
    rise: 1_000,
    plateau: 800,
    fall: 1_000,
};

/// The sip: starts 1.5 s into the period (so it does not coincide with the puff's start), rises for
/// 1.6 s —slowly—, holds 0.8 s and falls for 1.4 s.
const SIP: Gesture = Gesture {
    start: 1_500,
    rise: 1_600,
    plateau: 800,
    fall: 1_400,
};

/// The right tube's sip: in the left one's rest (which sips from 1.5 to 5.3 s of the same 7 s), from 0.1 s: rises
/// for 0.4 s, holds 0.4 s and falls for 0.4 s.
const RIGHT_SIP: Gesture = Gesture {
    start: 100,
    rise: 400,
    plateau: 400,
    fall: 400,
};

/// The side tube's puff: 8 s into its 14 s, rises for 0.9 s, holds 1.2 s and falls for 0.9 s.
const SIDE_PUFF: Gesture = Gesture {
    start: 8_000,
    rise: 900,
    plateau: 1_200,
    fall: 900,
};

/// The lip: 0.4 s into its 7 s, rises for 0.7 s, holds 0.7 s and falls for 0.7 s.
const LIP: Gesture = Gesture {
    start: 400,
    rise: 700,
    plateau: 700,
    fall: 700,
};

/// The pressure of sensors `PS1` to `PS4`, in kPa (+ puff, − sip), `t_ms` milliseconds
/// after starting. It repeats every 28 s (the least common multiple of the periods, 4, 7 and 14 s).
pub fn demo_pressure(t_ms: u64) -> [f32; 4] {
    let puff = PUFF_KPA * PUFF.level(t_ms % PUFF_PERIOD_MS);
    // `0.0 +` so that rest is 0 and not −0 (a negative number times 0).
    let sip = 0.0 + SIP_KPA * SIP.level(t_ms % SIP_PERIOD_MS);
    let right = 0.0 + RIGHT_SIP_KPA * RIGHT_SIP.level(t_ms % SIP_PERIOD_MS);
    let side = SIDE_PUFF_KPA * SIDE_PUFF.level(t_ms % SIDE_PERIOD_MS);
    [sip, puff, right, side]
}

/// The thread that applies [`demo_pressure`] to a [`Simulator`].
///
/// It stops with [`stop`](Self::stop) (which waits for it to finish) or when dropped; the Tauri layer
/// stops it on exiting the app.
#[derive(Debug)]
pub struct DemoSignal {
    stop: Arc<AtomicBool>,
    thread: Option<JoinHandle<()>>,
}

impl DemoSignal {
    /// Starts the thread, with the clock at zero.
    pub fn spawn(sim: Arc<Mutex<Simulator>>) -> io::Result<Self> {
        Self::spawn_with(sim, UPDATE_PERIOD)
    }

    /// Like [`spawn`](Self::spawn), with another update period (the tests do not wait).
    pub fn spawn_with(sim: Arc<Mutex<Simulator>>, period: Duration) -> io::Result<Self> {
        let stop = Arc::new(AtomicBool::new(false));
        let thread = thread::Builder::new().name("demo-signal".into()).spawn({
            let stop = stop.clone();
            move || {
                let start = Instant::now();
                while !stop.load(Ordering::Acquire) {
                    let t_ms = u64::try_from(start.elapsed().as_millis()).unwrap_or(u64::MAX);
                    apply(&sim, demo_pressure(t_ms), demo_lip(t_ms));
                    // `stop` wakes the thread before the wait ends.
                    thread::park_timeout(period);
                }
            }
        })?;
        Ok(Self {
            stop,
            thread: Some(thread),
        })
    }

    /// Stops the thread and waits for it to finish. Calling it again does nothing. The pressure stays
    /// as it was.
    pub fn stop(&mut self) {
        self.stop.store(true, Ordering::Release);
        if let Some(thread) = self.thread.take() {
            thread.thread().unpark();
            // A thread panic cannot be remedied here: the app is exiting.
            let _ = thread.join();
        }
    }
}

impl Drop for DemoSignal {
    fn drop(&mut self) {
        self.stop();
    }
}

/// Sets the pressure of the four sensors and the lip on the simulator.
fn apply(sim: &Mutex<Simulator>, kpa: [f32; 4], lip: f32) {
    let mut sim = sim.lock().unwrap_or_else(PoisonError::into_inner);
    for (sensor, kpa) in (1u8..).zip(kpa) {
        sim.set_pressure(sensor, kpa);
    }
    sim.set_lip(lip);
}

#[cfg(test)]
mod tests {
    use protocol::{Incoming, decode};
    use simulator::SimConfig;

    use super::*;

    /// One sample every 33 ms for `ms`.
    fn samples(ms: u64) -> Vec<(u64, [f32; 4])> {
        (0..=ms / 33)
            .map(|i| (i * 33, demo_pressure(i * 33)))
            .collect()
    }

    #[test]
    fn starts_at_rest() {
        assert_eq!(demo_pressure(0), [0.0; 4]);
    }

    #[test]
    fn the_centre_puff_rises_smoothly_to_1_2_kpa_and_falls_to_zero() {
        let puff: Vec<f32> = samples(PUFF_PERIOD_MS).iter().map(|(_, p)| p[1]).collect();
        let maximum = puff.iter().copied().fold(f32::MIN, f32::max);
        assert!((maximum - PUFF_KPA).abs() < 1e-6, "maximum {maximum}");
        // Rises without falling up to the maximum; then, falls without rising.
        let peak = puff.iter().position(|&p| p >= PUFF_KPA - 1e-6).unwrap();
        let plateau_end = puff.iter().rposition(|&p| p >= PUFF_KPA - 1e-6).unwrap();
        assert!(puff[..=peak].windows(2).all(|w| w[1] >= w[0]));
        assert!(puff[plateau_end..].windows(2).all(|w| w[1] <= w[0]));
        // Smooth ramp: from one sample to the next, never a jump (1.2 kPa in 1 s is
        // 0.04 kPa per sample on average; the peak of the curve reaches 0.06).
        let jump = puff
            .windows(2)
            .map(|w| (w[1] - w[0]).abs())
            .fold(0.0, f32::max);
        assert!(jump < 0.08, "jump of {jump} kPa between two samples");
        // And rests: the end of the period is at zero.
        assert_eq!(puff[puff.len() - 1], 0.0);
        assert_eq!(demo_pressure(3_500)[1], 0.0);
    }

    #[test]
    fn the_puff_repeats_every_4_s() {
        for t in (0..PUFF_PERIOD_MS).step_by(7) {
            assert_eq!(
                demo_pressure(t)[1],
                demo_pressure(t + PUFF_PERIOD_MS)[1],
                "t={t}"
            );
            assert_eq!(
                demo_pressure(t)[1],
                demo_pressure(t + 9 * PUFF_PERIOD_MS)[1],
                "t={t}"
            );
        }
    }

    #[test]
    fn the_left_sip_is_slow_and_reaches_minus_0_6_kpa_every_7_s() {
        let sip: Vec<f32> = samples(SIP_PERIOD_MS).iter().map(|(_, p)| p[0]).collect();
        let minimum = sip.iter().copied().fold(f32::MAX, f32::min);
        assert!((minimum - SIP_KPA).abs() < 1e-6, "minimum {minimum}");
        let jump = sip
            .windows(2)
            .map(|w| (w[1] - w[0]).abs())
            .fold(0.0, f32::max);
        assert!(jump < 0.04, "jump of {jump} kPa between two samples");
        for t in (0..SIP_PERIOD_MS).step_by(11) {
            assert_eq!(
                demo_pressure(t)[0],
                demo_pressure(t + SIP_PERIOD_MS)[0],
                "t={t}"
            );
        }
    }

    #[test]
    fn each_sensor_has_its_sign() {
        for (t, p) in samples(2 * 28_000) {
            assert!(p.iter().all(|k| k.is_finite()), "t={t}");
            assert!((SIP_KPA..=0.0).contains(&p[0]), "t={t}: PS1 {}", p[0]);
            assert!((0.0..=PUFF_KPA).contains(&p[1]), "t={t}: PS2 {}", p[1]);
            assert!((RIGHT_SIP_KPA..=0.0).contains(&p[2]), "t={t}: PS3 {}", p[2]);
            assert!((0.0..=SIDE_PUFF_KPA).contains(&p[3]), "t={t}: PS4 {}", p[3]);
        }
    }

    /// On a board with the four sensors (the rev05b) the right tube sips softly, and never while the left one sips:
    /// two mouthpiece tubes sipping at once are a combination, and the lone sips would not count.
    #[test]
    fn the_right_tube_sips_softly_and_never_with_the_left_one() {
        let all = samples(28_000);
        let minimum = all.iter().map(|(_, p)| p[2]).fold(f32::MAX, f32::min);
        assert!((minimum - RIGHT_SIP_KPA).abs() < 1e-6, "minimum {minimum}");
        // 15 % of the 2 kPa full scale: past the soft threshold (8 %), short of the hard one (40 %).
        assert!((0.08..0.40).contains(&(RIGHT_SIP_KPA.abs() / 2.0)));
        for (t, p) in &all {
            assert!(
                p[2] == 0.0 || p[0] == 0.0,
                "t={t}: PS1 {} and PS3 {}",
                p[0],
                p[2]
            );
        }
        assert_eq!(demo_pressure(0)[2], 0.0, "starts at rest");
    }

    /// The side tube puffs softly: a hard, long puff there is the slot gesture on the real controller.
    #[test]
    fn the_side_tube_puffs_softly_and_never_hard() {
        let maximum = samples(28_000)
            .iter()
            .map(|(_, p)| p[3])
            .fold(f32::MIN, f32::max);
        assert!((maximum - SIDE_PUFF_KPA).abs() < 1e-6, "maximum {maximum}");
        assert!((0.08..0.40).contains(&(SIDE_PUFF_KPA / 2.0)));
        assert_eq!(demo_pressure(0)[3], 0.0, "starts at rest");
    }

    #[test]
    fn the_lip_rises_smoothly_to_0_6_and_returns_to_rest_every_7_s() {
        let lip: Vec<f32> = (0..=LIP_PERIOD_MS / 33).map(|i| demo_lip(i * 33)).collect();
        assert_eq!(lip[0], 0.0, "starts at rest");
        let maximum = lip.iter().copied().fold(f32::MIN, f32::max);
        assert!((maximum - LIP_POSITION).abs() < 1e-6, "maximum {maximum}");
        assert!(lip.iter().all(|l| (0.0..=1.0).contains(l)));
        let jump = lip
            .windows(2)
            .map(|w| (w[1] - w[0]).abs())
            .fold(0.0, f32::max);
        assert!(jump < 0.06, "jump of {jump} between two samples");
        assert_eq!(lip[lip.len() - 1], 0.0, "rests at the end of the period");
        for t in (0..LIP_PERIOD_MS).step_by(13) {
            assert_eq!(demo_lip(t), demo_lip(t + LIP_PERIOD_MS), "t={t}");
        }
    }

    #[test]
    fn the_whole_cycle_lasts_28_s() {
        for t in (0..28_000).step_by(97) {
            assert_eq!(demo_pressure(t), demo_pressure(t + 28_000), "t={t}");
            assert_eq!(demo_lip(t), demo_lip(t + 28_000), "t={t}");
        }
    }

    #[test]
    fn a_huge_instant_does_not_panic() {
        let p = demo_pressure(u64::MAX);
        assert!(p.iter().all(|k| k.is_finite()));
    }

    /// The simulator with telemetry on; gives the latest sample as of `now_ms`.
    fn last_sample(sim: &Mutex<Simulator>, now_ms: u32) -> Option<protocol::Telemetry> {
        let mut sim = sim.lock().unwrap();
        sim.tick(now_ms).iter().rev().find_map(|l| match decode(l) {
            Ok(Incoming::Telemetry(t)) => Some(t),
            _ => None,
        })
    }

    fn simulator_with_telemetry() -> Arc<Mutex<Simulator>> {
        simulator_of(SimConfig::default())
    }

    fn simulator_of(config: SimConfig) -> Arc<Mutex<Simulator>> {
        let mut sim = Simulator::new(config);
        let r = sim.handle(r#"{"id":1,"cmd":"stream","on":true}"#);
        assert!(
            r.iter().any(|l| l.contains(r#""ok":true"#)),
            "stream: {r:?}"
        );
        Arc::new(Mutex::new(sim))
    }

    #[test]
    fn the_thread_moves_the_simulator_pressure_and_stop_halts_it() {
        let sim = simulator_with_telemetry();
        let mut signal = DemoSignal::spawn_with(sim.clone(), Duration::from_millis(2)).unwrap();

        // After a few moments the puff is already rising (at 300 ms it is ~0.2 kPa).
        let start = Instant::now();
        let mut seen = 0.0_f32;
        let mut clock = 0u32;
        while seen < 0.1 {
            assert!(
                start.elapsed() < Duration::from_secs(5),
                "the pressure did not move"
            );
            thread::sleep(Duration::from_millis(10));
            clock += 10;
            if let Some(t) = last_sample(&sim, clock) {
                seen = t.kpa[1];
            }
        }

        signal.stop();
        // Stopped: whatever is set by hand now, nobody touches it any more.
        sim.lock().unwrap().set_pressure(2, 0.0);
        thread::sleep(Duration::from_millis(40));
        clock += 1_000;
        let t = last_sample(&sim, clock).expect("there is a sample");
        assert_eq!(t.kpa[1], 0.0);
        // Calling it again does nothing and does not hang.
        signal.stop();
    }

    /// On a board with a lip (the rev05b) the thread moves it too.
    #[test]
    fn the_thread_moves_the_lip_of_the_rev05b() {
        let sim = simulator_of(SimConfig::rev05b());
        let mut signal = DemoSignal::spawn_with(sim.clone(), Duration::from_millis(2)).unwrap();
        let start = Instant::now();
        let mut seen = 0.0_f32;
        let mut clock = 0u32;
        while seen < 0.1 {
            assert!(
                start.elapsed() < Duration::from_secs(5),
                "the lip did not move"
            );
            thread::sleep(Duration::from_millis(10));
            clock += 10;
            if let Some(t) = last_sample(&sim, clock) {
                seen = t.lip;
            }
        }
        signal.stop();
    }

    #[test]
    fn dropping_the_signal_also_stops_the_thread() {
        let sim = simulator_with_telemetry();
        let signal = DemoSignal::spawn_with(sim.clone(), Duration::from_millis(2)).unwrap();
        let t0 = Instant::now();
        drop(signal);
        // With a long period the thread waits a long time between samples: dropping it does not wait it out.
        let long = DemoSignal::spawn_with(sim, Duration::from_secs(30)).unwrap();
        drop(long);
        assert!(
            t0.elapsed() < Duration::from_secs(5),
            "took {:?} to stop",
            t0.elapsed()
        );
    }
}
