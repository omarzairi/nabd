//! Nabd S9 — virtual IoT wearables. Each device of the seed opens a bidirectional gRPC stream
//! `nabd.telemetry.v1.DeviceGateway/Connect` to telemetry and streams vital signs and accelerometer samples that
//! follow a clinical scenario; a small admin REST API switches scenarios during the demonstration.

pub mod auth;
pub mod backoff;
pub mod config;
pub mod control;
pub mod device;
pub mod fleet;
pub mod observability;
pub mod proto;
pub mod scenario;
pub mod seed;
pub mod token;
