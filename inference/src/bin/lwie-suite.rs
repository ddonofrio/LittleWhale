//! Native-model driver for the suite's fixed-length greedy pair measurement.

#[cfg(all(
    target_os = "macos",
    target_arch = "aarch64",
    feature = "sequences",
    feature = "prefill-fp16"
))]
mod apple {
    use lwie::native_model::NativeModel;
    use std::{
        env, fs,
        io::{self, BufReader, Write},
        path::Path,
        time::Instant,
    };

    fn invalid(message: &str) -> io::Error {
        io::Error::new(io::ErrorKind::InvalidInput, message)
    }

    fn prompt_ids(path: &Path) -> io::Result<Vec<u32>> {
        let raw = fs::read_to_string(path)?;
        raw.trim()
            .strip_prefix('[')
            .and_then(|list| list.strip_suffix(']'))
            .ok_or_else(|| invalid("Expected a JSON array of prompt IDs"))?
            .split(',')
            .map(|part| part.trim().parse().map_err(|_| invalid("Invalid prompt ID")))
            .collect()
    }

    pub fn run() -> io::Result<()> {
        let args: Vec<_> = env::args().skip(1).collect();
        let [model_path, a, b, capacity, count, out] = args.as_slice() else {
            return Err(invalid("Usage: lwie-suite MODEL IDS_A IDS_B CAPACITY OUTPUT_COUNT OUT"));
        };
        let capacity = capacity.parse::<usize>().map_err(|_| invalid("Invalid capacity"))?;
        let count = count.parse::<usize>().map_err(|_| invalid("Invalid output length"))?;
        let prompts = [prompt_ids(Path::new(a))?, prompt_ids(Path::new(b))?];
        if count < 2 || prompts[0].len() < 2 || prompts.iter().any(|ids| {
            ids.len().checked_add(count).is_none_or(|length| length > capacity)
        }) {
            return Err(invalid("Prompts and output length must fit the context"));
        }

        let model = fs::File::open(model_path)?;
        let len = model.metadata()?.len();
        let mut model = NativeModel::load_sequences(BufReader::new(model), len, capacity, 2)?;
        #[cfg(feature = "sampling")]
        model.set_sampling(None)?;
        model.enable_speculation()?; // Reuse the two-column plain decode pass and scratch.
        let prefill = env::var("LWIE_PREFILL").unwrap_or_else(|_| "fp16".into());
        let (blocked, hybrid, fp16) = match prefill.as_str() {
            "fp16" => (true, true, true),
            "hybrid" => (true, true, false),
            "blocked" => (true, false, false),
            "serial" => (false, false, false),
            _ => return Err(invalid("Invalid LWIE_PREFILL")),
        };
        model.set_blocked_prefill(blocked)?;
        model.set_hybrid_prefill(hybrid)?;
        model.set_fp16_prefill(fp16)?;
        if let Ok(value) = env::var("LWIE_PREFILL_ATTENTION") {
            model.set_prefill_attention(value.parse()?);
        }
        if let Ok(value) = env::var("LWIE_KV_SHARING") {
            model.set_kv_sharing(value.parse()?)?;
        }
        if let Ok(value) = env::var("LWIE_ATTENTION_MATRIX") {
            model.set_matrix_reader(value.parse()?)?;
        }

        model.greedy(&prompts[0][..2])?;
        model.reset_sequence(0)?;
        model.reset_sequence(1)?;
        let allocated_before = model.metal_allocated_bytes();
        let mut ids = [Vec::with_capacity(count), Vec::with_capacity(count)];
        let mut prefill_ms = [0.0; 2];
        let mut first_ms = [0.0; 2];
        let start = Instant::now();
        let elapsed_ms = || start.elapsed().as_secs_f64() * 1000.0;
        for (s, prompt) in prompts.iter().enumerate() {
            model.select(s)?;
            prefill_ms[s] = elapsed_ms();
            ids[s].push(model.greedy(prompt)?);
            first_ms[s] = elapsed_ms();
        }

        let mut last_ms = 0.0;
        for step in 1..count {
            let tokens = model.step_sequences(&[(0, ids[0][step - 1]), (1, ids[1][step - 1])])?;
            ids[0].push(tokens[0]);
            ids[1].push(tokens[1]);
            if step + 1 == count {
                last_ms = elapsed_ms();
            }
        }
        let allocated_after = model.metal_allocated_bytes();
        let mut output = fs::File::create(out)?;
        writeln!(output, "{{\"requests\":[")?;
        for s in 0..2 {
            let comma = if s == 0 { "," } else { "" };
            writeln!(
                output,
                "{{\"prefill_start_ms\":{},\"prefill_end_ms\":{},\"first_ms\":{},\"last_ms\":{}}}{comma}",
                prefill_ms[s], first_ms[s], first_ms[s], last_ms
            )?;
        }
        writeln!(
            output,
            "],\"output_ids\":{ids:?},\"context\":{{\"n_ctx_seq\":{capacity},\"n_seq_max\":2}},\
             \"metal_allocated_before_bytes\":{allocated_before},\"metal_allocated_after_bytes\":{allocated_after}}}"
        )
    }
}

fn main() -> std::process::ExitCode {
    #[cfg(all(
        target_os = "macos",
        target_arch = "aarch64",
        feature = "sequences",
        feature = "prefill-fp16"
    ))]
    if let Err(error) = apple::run() {
        eprintln!("lwie-suite: {error}");
        return std::process::ExitCode::FAILURE;
    } else {
        return std::process::ExitCode::SUCCESS;
    }

    #[cfg(not(all(
        target_os = "macos",
        target_arch = "aarch64",
        feature = "sequences",
        feature = "prefill-fp16"
    )))]
    {
        eprintln!("lwie-suite requires Apple Silicon and the sequences,prefill-fp16 features");
        std::process::ExitCode::FAILURE
    }
}
