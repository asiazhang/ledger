use std::env;
use std::fs;
use std::io::Write;
use std::path::PathBuf;

use flate2::Compression;
use flate2::write::GzEncoder;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    println!("cargo::rerun-if-changed=assets/demo_seed");
    let seed_dir = PathBuf::from("assets/demo_seed");
    let mut entries = fs::read_dir(&seed_dir)?
        .filter_map(Result::ok)
        .map(|entry| entry.path())
        .filter(|path| path.extension().and_then(|s| s.to_str()) == Some("sql"))
        .collect::<Vec<_>>();
    entries.sort();

    let mut combined = Vec::new();
    for path in entries {
        println!("cargo::rerun-if-changed={}", path.display());
        combined.extend_from_slice(&fs::read(&path)?);
        if !combined.ends_with(b"\n") {
            combined.push(b'\n');
        }
    }

    let out_path = PathBuf::from(env::var("OUT_DIR")?).join("demo_seed.sql.gz");
    let file = fs::File::create(&out_path)?;
    let mut encoder = GzEncoder::new(file, Compression::best());
    encoder.write_all(&combined)?;
    encoder.finish()?;
    Ok(())
}
