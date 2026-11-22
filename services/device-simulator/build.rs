//! Generates the gRPC client (and the test server) of `nabd.telemetry.v1` from the contract module, with the
//! protoc binary shipped by `protoc-bin-vendored` (no system installation).

use std::path::PathBuf;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let manifest = PathBuf::from(std::env::var("CARGO_MANIFEST_DIR")?);
    let contracts = manifest.join("../../contracts/proto");
    let third_party = manifest.join("third_party");
    let telemetry = contracts.join("nabd/telemetry/v1/telemetry.proto");

    let protoc = protoc_bin_vendored::protoc_bin_path()?;
    // SAFETY: build scripts are single-threaded; PROTOC is read by tonic-prost-build below.
    unsafe { std::env::set_var("PROTOC", protoc) };

    tonic_prost_build::configure()
        .build_client(true)
        .build_server(true) // used by the in-process fake telemetry server of the tests
        // The `connect` transport helper would collide with the `Connect` RPC: channels are built explicitly.
        .build_transport(false)
        .compile_protos(
            std::slice::from_ref(&telemetry),
            &[contracts, third_party, protoc_bin_vendored::include_path()?],
        )?;

    println!("cargo:rerun-if-changed={}", telemetry.display());
    println!("cargo:rerun-if-changed=build.rs");
    Ok(())
}
