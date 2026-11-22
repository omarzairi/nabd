//! Exponential backoff with jitter for reconnections (design spec §10): the cap doubles from `base` to `max`;
//! each delay is drawn in [cap/2, cap] ("equal jitter") so that the six devices do not reconnect in lockstep.

use std::time::Duration;

use crate::scenario::prng::Prng;

/// Reconnection backoff of one device.
#[derive(Debug)]
pub struct Backoff {
    base: Duration,
    max: Duration,
    attempt: u32,
    rng: Prng,
}

impl Backoff {
    /// Creates a backoff starting at `base`, capped at `max`.
    pub fn new(base: Duration, max: Duration, seed: u64) -> Self {
        Self { base, max, attempt: 0, rng: Prng::new(seed) }
    }

    /// Upper bound of the next delay.
    pub fn cap(&self) -> Duration {
        let factor = 1u32 << self.attempt.min(20);
        self.base.saturating_mul(factor).min(self.max)
    }

    /// Delay before the next attempt.
    pub fn next_delay(&mut self) -> Duration {
        let cap = self.cap();
        self.attempt = self.attempt.saturating_add(1);
        let half = cap / 2;
        half + half.mul_f64(self.rng.next_f64())
    }

    /// Back to the base delay (after a healthy session).
    pub fn reset(&mut self) {
        self.attempt = 0;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn delays_double_up_to_the_cap_with_jitter() {
        let mut b = Backoff::new(Duration::from_millis(500), Duration::from_secs(30), 1);
        let mut caps = Vec::new();
        for _ in 0..12 {
            let cap = b.cap();
            let d = b.next_delay();
            assert!(d >= cap / 2 && d <= cap, "delay {d:?} outside [{:?}, {cap:?}]", cap / 2);
            caps.push(cap.as_millis());
        }
        assert_eq!(&caps[..7], &[500, 1000, 2000, 4000, 8000, 16000, 30000]);
        assert!(caps[7..].iter().all(|c| *c == 30000));
    }

    #[test]
    fn reset_returns_to_the_base_delay() {
        let mut b = Backoff::new(Duration::from_millis(500), Duration::from_secs(30), 2);
        for _ in 0..5 {
            b.next_delay();
        }
        b.reset();
        assert!(b.next_delay() <= Duration::from_millis(500));
    }

    #[test]
    fn jitter_spreads_the_devices() {
        let delays: Vec<Duration> = (0..6)
            .map(|seed| Backoff::new(Duration::from_secs(1), Duration::from_secs(30), seed).next_delay())
            .collect();
        let first = delays[0];
        assert!(delays.iter().any(|d| *d != first), "devices must not reconnect in lockstep: {delays:?}");
    }
}
