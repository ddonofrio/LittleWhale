use std::{io, process::ExitCode};

const USAGE: &str = "Usage: lwie MODEL.gguf N \"TEXT\" | lwie MODEL.gguf --interactive\n       lwie MODEL.gguf (--text TEXT | --word WORD | --ids ID,ID,... | --ids-file PATH) [--max-tokens N]\n       lwie MODEL.gguf --tokenize-file PATH (prints the IDs of a text file)\n       lwie MODEL.gguf PROMPT PROMPT [--max-tokens N]   (with sequences: two prompts, each a --text/--word/--ids/--ids-file pair, generated together)\nEnvironment: LWIE_CAPACITY=N context positions to allocate (default: the prompt and the continuation; 2048 interactive)\nEnvironment (with kv-shared): LWIE_KV_SHARING=auto|auto:N|always|off\nEnvironment (with attention-chunked): LWIE_ATTENTION=chunked|legacy LWIE_CHUNKED_READER=auto|serial|split\nEnvironment (with attention-matrix): LWIE_ATTENTION_MATRIX=auto|always|off|lanes:N|from:N\nEnvironment (with prefill-blocked): LWIE_PREFILL=blocked|hybrid|fp16|serial\nEnvironment (with prefill-fp16): LWIE_PREFILL_ATTENTION=auto|auto:N|block|query\nEnvironment (with speculative): LWIE_SPECULATE=lookup|mtp|off\nEnvironment (with mtp): LWIE_MTP_GGUF=HEAD.gguf LWIE_MTP_DRAFT=1..8 LWIE_MTP_VOCAB=context:N|exact|rows:N|high|high:N[,...] (speculating: context:16384) LWIE_MTP_START=prompt|generated LWIE_MTP_CATCH_UP=lazy|eager LWIE_MTP_PREFILL=auto|feed|empty (auto: feed prompts up to 8,192 IDs)\nWith sampling: --chat REQUEST.json (an OpenAI-style request: system and user messages, tools, enable_thinking); LWIE_SAMPLING=recommended[,seed=N]|greedy|temp=T,top_k=K,top_p=P,min_p=M,presence=X,frequency=X,repeat=X,last_n=N,seed=N";

#[cfg(all(target_os = "macos", target_arch = "aarch64"))]
use apple::run;

#[cfg(all(target_os = "macos", target_arch = "aarch64"))]
mod apple {
    use super::*;
    use std::{env, fs::File, io::{BufReader, Write}, time::Instant};
    use lwie::{attention_dispatch::{AttentionPath, KvSharing, MatrixReader, PrefillAttention}, bpe::ByteBpe, native_model::NativeModel, text};

    fn invalid() -> io::Error { io::Error::new(io::ErrorKind::InvalidInput, USAGE) }

    fn count(value: &str) -> io::Result<usize> {
        value.parse().ok().filter(|n| (1..=1024).contains(n)).ok_or_else(invalid)
    }

    fn encode(mode: &str, value: &str, tokenizer: &ByteBpe) -> io::Result<Vec<u32>> {
        let ids = match mode {
            "--text" => text::encode(tokenizer, value)?,
            "--word" if value.bytes().all(|b| b.is_ascii_alphabetic()) => tokenizer.encode_piece(value)?,
            "--ids-file" => return super::ids_from(&std::fs::read_to_string(value)?),
            "--ids" => value.split(',').map(|piece| {
                let id: u32 = piece.parse().map_err(|_| invalid())?;
                if u64::from(id) >= lwie::qwen35::VOCABULARY { return Err(invalid()); }
                Ok(id)
            }).collect::<io::Result<_>>()?,
            _ => return Err(invalid()),
        };
        if ids.is_empty() { return Err(invalid()); }
        Ok(ids)
    }

    fn generate(model: &mut NativeModel, tokenizer: &ByteBpe, ids: &[u32], max: usize, verbose: bool)
        -> io::Result<()>
    {
        let started = Instant::now();
        let mut generated = Vec::with_capacity(max);
        let mut bytes = Vec::new();
        let mut id = model.greedy(ids)?;
        let first = started.elapsed();
        #[cfg(feature = "prefill-blocked")]
        eprintln!("metal_allocated_after_prompt_bytes={}", model.metal_allocated_bytes());
        let decode_started = Instant::now();
        for step in 0..max {
            generated.push(id);
            if lwie::qwen35::ends_generation(id, tokenizer.eos()) { break; }
            match tokenizer.decode_bytes(id) {
                Ok(part) => bytes.extend(part),
                Err(error) => eprintln!("output_bytes_unavailable_for_id_{id}={error}"),
            }
            if step + 1 < max { id = model.greedy(&[id])?; }
        }
        let decode = decode_started.elapsed();
        let decoded = String::from_utf8_lossy(&bytes);
        if verbose {
            if max == 1 { println!("output_id={}", generated[0]); }
            println!("output_ids={generated:?}");
            let hex: Vec<_> = bytes.iter().map(|b| format!("{b:02x}")).collect();
            println!("output_hex={}", hex.join(""));
            println!("output_text={decoded:?}");
        } else {
            println!("{decoded}");
        }
        eprintln!("first_token_ms={:.1} decode_ms={:.1} decode_tokens={}",
            first.as_secs_f64()*1000.0, decode.as_secs_f64()*1000.0, generated.len().saturating_sub(1));
        eprintln!("generation_ms={:.1} tokens={}", started.elapsed().as_secs_f64()*1000.0, generated.len());
        Ok(())
    }

    /// Greedy generation through speculative passes: the proposer guesses
    /// what follows, a pass checks the anchor and the guesses at once, and
    /// the kept prefix is the plain greedy output. Prints what `generate`
    /// prints, then the passes by width and the acceptance.
    #[cfg(feature = "speculative")]
    fn generate_speculative(model: &mut NativeModel, tokenizer: &ByteBpe, ids: &[u32], max: usize)
        -> io::Result<()>
    {
        use lwie::propose::{Proposer, SuffixConfig, SuffixLookup};
        let mut proposer = SuffixLookup::new(SuffixConfig::default());
        proposer.reserve(model.capacity());
        let started = Instant::now();
        let id = model.greedy(ids)?;
        let first = started.elapsed();
        let decode_started = Instant::now();
        proposer.observe(ids);
        proposer.observe(&[id]);
        let (generated, stats) = lwie::speculate::generate(model, &mut proposer, id, max, tokenizer.eos())?;
        let decode = decode_started.elapsed();
        let mut bytes = Vec::new();
        for &token in &generated {
            match tokenizer.decode_bytes(token) {
                Ok(part) => bytes.extend(part),
                Err(error) => eprintln!("output_bytes_unavailable_for_id_{token}={error}"),
            }
        }
        println!("output_ids={generated:?}");
        let hex: Vec<_> = bytes.iter().map(|b| format!("{b:02x}")).collect();
        println!("output_hex={}", hex.join(""));
        println!("output_text={:?}", String::from_utf8_lossy(&bytes));
        eprintln!("first_token_ms={:.1} decode_ms={:.1} decode_tokens={}",
            first.as_secs_f64()*1000.0, decode.as_secs_f64()*1000.0, generated.len().saturating_sub(1));
        eprintln!("generation_ms={:.1} tokens={}", started.elapsed().as_secs_f64()*1000.0, generated.len());
        let total = stats.total();
        let by_width: Vec<_> = [1, 2, 4, 8].iter().map(|&w| format!("{w}:{}", stats.passes[w])).collect();
        eprintln!("speculative_passes={total} by_width={} proposed={} accepted={} tokens_per_pass={:.3}",
            by_width.join(","), stats.proposed, stats.accepted,
            generated.len().saturating_sub(1) as f64 / total.max(1) as f64);
        Ok(())
    }

    /// Two prompts given as `MODE VALUE MODE VALUE [--max-tokens N]`, each
    /// mode `--ids`, `--ids-file`, `--text` or `--word`.
    #[cfg(feature = "sequences")]
    fn pair_command(args: &[String]) -> io::Result<Option<([(&str, &str); 2], usize)>> {
        let prompt = |m: &String| matches!(m.as_str(), "--ids" | "--ids-file" | "--text" | "--word");
        Ok(match args {
            [m1, v1, m2, v2] if prompt(m1) && prompt(m2) => Some(([(m1.as_str(), v1.as_str()), (m2.as_str(), v2.as_str())], 1)),
            [m1, v1, m2, v2, flag, n] if prompt(m1) && prompt(m2) && flag == "--max-tokens" =>
                Some(([(m1.as_str(), v1.as_str()), (m2.as_str(), v2.as_str())], count(n)?)),
            _ => None,
        })
    }

    /// Two requests at once: each prompt through the same prefill call it
    /// would get alone, one after the other, then both generated together,
    /// one pass advancing both, until each has `max` tokens or the end of
    /// sequence (a sequence that finishes first leaves the other to plain
    /// steps). Each sequence's IDs are those of its plain greedy generation
    /// alone.
    #[cfg(feature = "sequences")]
    fn run_pair(path: &std::ffi::OsStr, prompts: [(&str, &str); 2], max: usize) -> io::Result<()> {
        let speculate = match env::var("LWIE_SPECULATE").as_deref() {
            Ok("off") | Err(env::VarError::NotPresent) => None,
            Ok("lookup") => Some(false),
            Ok("mtp") if cfg!(feature = "mtp") => Some(true),
            _ => return Err(io::Error::new(io::ErrorKind::InvalidInput,
                "LWIE_SPECULATE must be lookup, mtp (with the mtp feature) or off")),
        };
        let (blocked, hybrid, fp16) = match env::var("LWIE_PREFILL").as_deref() {
            Ok("blocked") => (true, false, false),
            Ok("hybrid") => (true, true, false),
            Ok("fp16") => (true, true, true),
            Ok("serial") | Err(env::VarError::NotPresent) => (false, false, false),
            _ => return Err(io::Error::new(io::ErrorKind::InvalidInput, "LWIE_PREFILL must be blocked, hybrid, fp16, or serial")),
        };
        let file = File::open(path)?;
        let len = file.metadata()?.len();
        let mut reader = BufReader::new(file);
        let tokenizer = ByteBpe::from_gguf(lwie::gguf::read_tokenizer(&mut reader, len)?)?;
        let loaded = Instant::now();
        let ids = prompts.iter().map(|&(mode, value)| encode(mode, value, &tokenizer)).collect::<io::Result<Vec<_>>>()?;
        println!("backend=LWIE/Metal gguf_bytes={len} sequences=2");
        for (s, (ids, &(mode, value))) in ids.iter().zip(&prompts).enumerate() {
            println!("sequence={s} input_ids={ids:?}");
            if mode != "--ids" { println!("sequence={s} input_text={value:?}"); }
        }
        let needed = ids.iter().map(Vec::len).max().unwrap_or(0).checked_add(max - 1).ok_or_else(invalid)?;
        let requested = match env::var("LWIE_CAPACITY") {
            Ok(raw) => Some(raw.parse::<usize>().ok().filter(|&n| n > 0).ok_or_else(|| io::Error::new(
                io::ErrorKind::InvalidInput, "LWIE_CAPACITY must be a positive number of positions"))?),
            Err(_) => None,
        };
        // Each sequence gets this many positions.
        let capacity = super::capacity(needed, requested)?;
        let mut model = NativeModel::load_sequences(reader, len, capacity, 2)?;
        if let Ok(raw) = env::var("LWIE_KV_SHARING") { model.set_kv_sharing(raw.parse::<KvSharing>()?)?; }
        if let Ok(raw) = env::var("LWIE_ATTENTION_MATRIX") { model.set_matrix_reader(raw.parse::<MatrixReader>()?)?; }
        // Every step then reads attention with the pass's arithmetic.
        model.enable_speculation()?;
        model.set_blocked_prefill(blocked)?;
        model.set_hybrid_prefill(hybrid)?;
        model.set_fp16_prefill(fp16)?;
        #[cfg(feature = "prefill-fp16")]
        if let Ok(raw) = env::var("LWIE_PREFILL_ATTENTION") { model.set_prefill_attention(raw.parse::<PrefillAttention>()?); }
        // LWIE_SAMPLING=...,seed=S: sequence s draws with seed S + s.
        #[cfg(feature = "sampling")]
        if let Ok(raw) = env::var("LWIE_SAMPLING") { model.set_sampling(Some(lwie::sample::Params::parse(&raw)?))?; }
        println!("context_capacity={capacity}");
        eprintln!("load_ms={:.1}", loaded.elapsed().as_secs_f64() * 1000.0);
        eprintln!("metal_allocated_bytes={}", model.metal_allocated_bytes());
        let prompts: Vec<&[u32]> = ids.iter().map(Vec::as_slice).collect();
        let joint = match speculate {
            None => lwie::native_model::sequences::generate(&mut model, &prompts, &[max, max], tokenizer.eos())?,
            Some(with_head) => {
                #[cfg(feature = "mtp")]
                let mut head = if with_head {
                    let path = env::var_os("LWIE_MTP_GGUF").ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput,
                        "LWIE_SPECULATE=mtp needs LWIE_MTP_GGUF"))?;
                    let mut head = lwie::native_model::mtp::MtpHead::load(&model, path)?;
                    let vocab = env::var("LWIE_MTP_VOCAB").unwrap_or_else(|_| lwie::native_model::mtp::DEFAULT_VOCAB.into());
                    head.set_variants(&[vocab.parse()?])?;
                    eprintln!("mtp_vocab={vocab}");
                    eprintln!("mtp_resident_bytes={}", head.resident_bytes());
                    Some(head)
                } else { None };
                #[cfg(not(feature = "mtp"))]
                let mut head: Option<lwie::native_model::sequences::Head> = { let _ = with_head; None };
                let run = lwie::native_model::sequences::generate_speculative(&mut model, &prompts, &[max, max],
                    tokenizer.eos(), head.as_mut())?;
                for s in 0..2 {
                    let rows: Vec<String> = (1..=8).map(|r| format!("{r}:{}", run.rows[s][r])).collect();
                    eprintln!("sequence={s} lookup={:?} head={:?} drafted={} lane_rows={}", run.lookup[s], run.head[s],
                        run.drafted[s], rows.join(","));
                }
                run.joint
            }
        };
        eprintln!("metal_allocated_after_run_bytes={}", model.metal_allocated_bytes());
        for (s, run) in joint.sequences.iter().enumerate() {
            let mut bytes = Vec::new();
            for &token in &run.output {
                match tokenizer.decode_bytes(token) {
                    Ok(part) => bytes.extend(part),
                    Err(error) => eprintln!("output_bytes_unavailable_for_id_{token}={error}"),
                }
            }
            println!("sequence={s} output_ids={:?}", run.output);
            println!("sequence={s} output_text={:?}", String::from_utf8_lossy(&bytes));
            let after_first = run.output.len().saturating_sub(1);
            eprintln!("sequence={s} first_token_ms={:.1} decode_ms={:.1} decode_tokens={after_first} decode_tps={:.2}",
                run.first_token.as_secs_f64() * 1000.0, run.decode.as_secs_f64() * 1000.0,
                after_first as f64 / run.decode.as_secs_f64().max(f64::MIN_POSITIVE));
        }
        let generated: usize = joint.sequences.iter().map(|run| run.output.len().saturating_sub(1)).sum();
        eprintln!("aggregate_tokens={generated} aggregate_ms={:.1} aggregate_tps={:.2} steps_by_live=1:{},2:{}",
            joint.joint.as_secs_f64() * 1000.0, generated as f64 / joint.joint.as_secs_f64().max(f64::MIN_POSITIVE),
            joint.steps_by_live[1], joint.steps_by_live[2]);
        Ok(())
    }

    fn interactive(mut model: NativeModel, tokenizer: &ByteBpe) -> io::Result<()> {
        loop {
            eprint!("louie> ");
            io::stderr().flush()?;
            let mut line = String::new();
            if io::stdin().read_line(&mut line)? == 0 { break; }
            let line = line.strip_suffix("\r\n").or_else(|| line.strip_suffix('\n')).unwrap_or(&line);
            if line == "/exit" { break; }
            let result = (|| {
                let (n, prompt) = line.split_once(' ').ok_or_else(invalid)?;
                let max = count(n)?;
                let ids = encode("--text", prompt, tokenizer)?;
                if ids.len().checked_add(max - 1).is_none_or(|n| n > model.capacity()) {
                    return Err(io::Error::new(io::ErrorKind::InvalidInput, "Prompt and continuation exceed the context capacity"));
                }
                model.reset()?;
                generate(&mut model, tokenizer, &ids, max, false)
            })();
            if let Err(error) = result { eprintln!("lwie: {error}"); }
        }
        Ok(())
    }

    pub(super) fn run() -> io::Result<()> {
        let mut args = env::args_os().skip(1);
        let path = args.next().ok_or_else(invalid)?;
        if path == "--help" || path == "-h" { println!("{USAGE}"); return Ok(()); }
        let args = args.map(|v| v.into_string().map_err(|_| invalid())).collect::<io::Result<Vec<_>>>()?;
        #[cfg(feature = "sequences")]
        if let Some((prompts, max)) = pair_command(&args)? { return run_pair(&path, prompts, max); }
        let command = match args.as_slice() {
            [flag] if flag == "--interactive" => None,
            [mode, value] if mode.starts_with("--") => Some((mode.as_str(), value.as_str(), 1)),
            [mode, value, flag, n] if flag == "--max-tokens" => Some((mode.as_str(), value.as_str(), count(n)?)),
            [n, value] => Some(("--text", value.as_str(), count(n)?)),
            _ => return Err(invalid()),
        };
        let kv_sharing = match env::var("LWIE_KV_SHARING") {
            Ok(raw) => Some(raw.parse::<KvSharing>()?),
            Err(env::VarError::NotPresent) => None,
            Err(error) => return Err(io::Error::new(io::ErrorKind::InvalidInput, error)),
        };
        let matrix_reader = match env::var("LWIE_ATTENTION_MATRIX") {
            Ok(raw) => Some(raw.parse::<MatrixReader>()?),
            Err(env::VarError::NotPresent) => None,
            Err(error) => return Err(io::Error::new(io::ErrorKind::InvalidInput, error)),
        };
        let requested_capacity = match env::var("LWIE_CAPACITY") {
            Ok(raw) => Some(raw.parse::<usize>().ok().filter(|&n| n > 0).ok_or_else(|| io::Error::new(
                io::ErrorKind::InvalidInput, "LWIE_CAPACITY must be a positive number of positions"))?),
            Err(env::VarError::NotPresent) => None,
            Err(error) => return Err(io::Error::new(io::ErrorKind::InvalidInput, error)),
        };
        let attention_path = match env::var("LWIE_ATTENTION") {
            Ok(raw) => Some(raw.parse::<AttentionPath>()?),
            Err(env::VarError::NotPresent) => None,
            Err(error) => return Err(io::Error::new(io::ErrorKind::InvalidInput, error)),
        };
        let (blocked_prefill,hybrid_prefill,fp16_prefill)=match env::var("LWIE_PREFILL") {
            Ok(raw) if raw=="blocked"=>(true,false,false),
            Ok(raw) if raw=="hybrid"=>(true,true,false),
            Ok(raw) if raw=="fp16"=>(true,true,true),
            Ok(raw) if raw=="serial"=>(false,false,false),
            Err(env::VarError::NotPresent)=>(false,false,false),
            _=>return Err(io::Error::new(io::ErrorKind::InvalidInput,"LWIE_PREFILL must be blocked, hybrid, fp16, or serial")),
        };
        let prefill_attention = match env::var("LWIE_PREFILL_ATTENTION") {
            Ok(raw) if cfg!(feature = "prefill-fp16") => Some(raw.parse::<PrefillAttention>()?),
            Ok(_) => return Err(io::Error::new(io::ErrorKind::Unsupported,
                "LWIE_PREFILL_ATTENTION requires the prefill-fp16 Cargo feature")),
            Err(env::VarError::NotPresent) => None,
            Err(error) => return Err(io::Error::new(io::ErrorKind::InvalidInput, error)),
        };
        #[cfg(not(feature = "prefill-fp16"))]
        let _ = prefill_attention;
        // Plain generation stays the default, also in a speculative build.
        let speculate = match env::var("LWIE_SPECULATE") {
            Ok(raw) if raw == "lookup" && cfg!(feature = "speculative") => true,
            // The MTP head as the second proposer, after the lookup.
            Ok(raw) if raw == "mtp" && cfg!(feature = "mtp") => true,
            Ok(raw) if raw == "lookup" => return Err(io::Error::new(io::ErrorKind::Unsupported,
                "LWIE_SPECULATE=lookup requires the speculative Cargo feature")),
            Ok(raw) if raw == "off" => false,
            Err(env::VarError::NotPresent) => false,
            _ => return Err(io::Error::new(io::ErrorKind::InvalidInput, "LWIE_SPECULATE must be lookup, mtp or off")),
        };
        if speculate && command.is_none() {
            return Err(io::Error::new(io::ErrorKind::Unsupported, "LWIE_SPECULATE applies to one-shot generation"));
        }
        let file = File::open(path)?;
        let len = file.metadata()?.len();
        let mut reader = BufReader::new(file);
        let data = lwie::gguf::read_tokenizer(&mut reader, len)?;
        #[cfg(feature = "sampling")]
        let specials = lwie::chat::Specials::from_gguf(&data);
        let tokenizer = ByteBpe::from_gguf(data)?;
        // Greedy unless LWIE_SAMPLING names parameters.
        #[cfg(feature = "sampling")]
        let sampling = match env::var("LWIE_SAMPLING") {
            Ok(raw) => Some(lwie::sample::Params::parse(&raw)?),
            Err(env::VarError::NotPresent) => None,
            Err(error) => return Err(io::Error::new(io::ErrorKind::InvalidInput, error)),
        };
        let loaded = Instant::now();
        // Tokenize a file and stop, without loading the weights.
        if let Some(("--tokenize-file", value, _)) = command {
            let ids = text::encode(&tokenizer, &std::fs::read_to_string(value)?)?;
            println!("{ids:?}");
            return Ok(());
        }
        if let Some((mode, value, max)) = command {
            // `--chat REQUEST.json`: the request in the model's chat format.
            #[cfg(feature = "sampling")]
            let ids = if mode == "--chat" {
                let request = lwie::chat::Request::from_json(&std::fs::read_to_string(value)?)?;
                lwie::chat::prompt(&request, &specials, &tokenizer)?
            } else { encode(mode, value, &tokenizer)? };
            #[cfg(not(feature = "sampling"))]
            let ids = encode(mode, value, &tokenizer)?;
            println!("backend=LWIE/Metal gguf_bytes={len}");
            println!("input_ids={ids:?}");
            if mode != "--ids" { println!("input_text={value:?}"); }
            // A pass writes K/V for every position it checks, kept or not.
            #[cfg(feature = "speculative")]
            let slack = if speculate { lwie::speculate::MAX_WIDTH } else { 0 };
            #[cfg(not(feature = "speculative"))]
            let slack = 0;
            let capacity = ids.len().checked_add(max - 1 + slack).ok_or_else(invalid)?;
            // MTP shadow drafting writes the head's cache up to k positions past the last token.
            #[cfg(feature = "mtp")]
            let mtp_draft = lwie::native_model::mtp::draft_length_from_env()?;
            #[cfg(feature = "mtp")]
            let capacity = capacity + mtp_draft.unwrap_or(0);
            let capacity = super::capacity(capacity, requested_capacity)?;
            let mut model = NativeModel::load(reader, len, capacity)?;
            println!("context_capacity={capacity}");
            if let Some(policy) = kv_sharing { model.set_kv_sharing(policy)?; }
            if let Some(policy) = matrix_reader { model.set_matrix_reader(policy)?; }
            #[cfg(feature = "speculative")]
            if speculate {
                model.enable_speculation()?;
                let reader = if cfg!(feature = "attention-chunked") { "chunked" } else { "legacy" };
                eprintln!("speculative: every step uses the {reader} attention reader, whose arithmetic the pass has");
            }
            match attention_path {
                Some(_) if speculate => eprintln!("speculative: LWIE_ATTENTION ignored"),
                Some(path) => model.set_attention_path(path)?,
                None => {}
            }
            model.set_blocked_prefill(blocked_prefill)?;
            model.set_hybrid_prefill(hybrid_prefill)?;
            model.set_fp16_prefill(fp16_prefill)?;
            #[cfg(feature = "prefill-fp16")]
            if let Some(choice) = prefill_attention { model.set_prefill_attention(choice); }
            #[cfg(feature = "sampling")]
            if let Some(params) = sampling {
                model.set_sampling(Some(params))?;
                eprintln!("sampling: {params:?}");
            }
            eprintln!("load_ms={:.1}", loaded.elapsed().as_secs_f64()*1000.0);
            #[cfg(feature = "prefill-blocked")]
            eprintln!("metal_allocated_bytes={}", model.metal_allocated_bytes());
            #[cfg(feature = "speculative")]
            #[cfg(feature = "mtp")]
            if speculate && env::var("LWIE_SPECULATE").as_deref() == Ok("mtp") {
                return lwie::native_model::mtp::speculative_console(&mut model, &ids, max, tokenizer.eos());
            }
            #[cfg(feature = "speculative")]
            if speculate { return generate_speculative(&mut model, &tokenizer, &ids, max); }
            #[cfg(feature = "mtp")]
            if let Some(k) = mtp_draft {
                return lwie::native_model::mtp::shadow_console(&mut model, &ids, max, k, tokenizer.eos());
            }
            generate(&mut model, &tokenizer, &ids, max, true)
        } else {
            let mut model = NativeModel::load(reader, len, requested_capacity.unwrap_or(2048))?;
            if let Some(policy) = kv_sharing { model.set_kv_sharing(policy)?; }
            if let Some(policy) = matrix_reader { model.set_matrix_reader(policy)?; }
            if let Some(path) = attention_path { model.set_attention_path(path)?; }
            model.set_blocked_prefill(blocked_prefill)?;
            model.set_hybrid_prefill(hybrid_prefill)?;
            model.set_fp16_prefill(fp16_prefill)?;
            #[cfg(feature = "prefill-fp16")]
            if let Some(choice) = prefill_attention { model.set_prefill_attention(choice); }
            eprintln!("load_ms={:.1}; enter N TEXT, /exit to quit", loaded.elapsed().as_secs_f64()*1000.0);
            interactive(model, &tokenizer)
        }
    }
}

/// The context capacity to allocate: `needed` positions, or the requested
/// capacity when one is given, which must hold them.
fn capacity(needed: usize, requested: Option<usize>) -> io::Result<usize> {
    match requested {
        None => Ok(needed),
        Some(n) if n >= needed => Ok(n),
        Some(n) => Err(io::Error::new(io::ErrorKind::InvalidInput,
            format!("LWIE_CAPACITY={n} is below the {needed} positions the prompt and continuation need"))),
    }
}

/// Token IDs from a file: decimal numbers separated by anything else, so a
/// JSON list and a comma- or whitespace-separated list both read.
fn ids_from(text: &str) -> io::Result<Vec<u32>> {
    let invalid = || io::Error::new(io::ErrorKind::InvalidInput, "The IDs file holds an invalid token ID");
    let ids = text.split(|c: char| !c.is_ascii_digit()).filter(|piece| !piece.is_empty()).map(|piece| {
        piece.parse::<u32>().ok().filter(|&id| u64::from(id) < lwie::qwen35::VOCABULARY).ok_or_else(invalid)
    }).collect::<io::Result<Vec<_>>>()?;
    if ids.is_empty() { return Err(invalid()); }
    Ok(ids)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_capacity_is_the_need_unless_a_larger_one_is_asked_for() {
        assert_eq!(capacity(3_100, None).unwrap(), 3_100);
        assert_eq!(capacity(51_024, Some(51_200)).unwrap(), 51_200);
        assert!(capacity(51_024, Some(50_000)).is_err());
    }

    #[test]
    fn an_ids_file_reads_json_and_plain_lists() {
        assert_eq!(ids_from("[1, 22, 333]\n").unwrap(), [1, 22, 333]);
        assert_eq!(ids_from("1,22\n333").unwrap(), [1, 22, 333]);
        assert!(ids_from("[]").is_err());
        assert!(ids_from("[248320]").is_err());
    }
}

#[cfg(not(all(target_os = "macos", target_arch = "aarch64")))]
fn run() -> io::Result<()> {
    Err(io::Error::new(io::ErrorKind::Unsupported, "LWIE needs Apple Silicon and Metal"))
}

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => { eprintln!("lwie: {error}"); ExitCode::FAILURE }
    }
}
