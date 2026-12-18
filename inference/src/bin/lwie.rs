use std::{io, process::ExitCode};

const USAGE: &str = "Usage: lwie MODEL.gguf N \"TEXT\" | lwie MODEL.gguf --interactive\n       lwie MODEL.gguf (--text TEXT | --word WORD | --ids ID,ID,...) [--max-tokens N]\nEnvironment (with kv-shared): LWIE_KV_SHARING=auto|auto:N|always|off\nEnvironment (with attention-chunked): LWIE_ATTENTION=chunked|legacy\nEnvironment (with prefill-blocked): LWIE_PREFILL=blocked|hybrid|fp16|serial";

#[cfg(all(target_os = "macos", target_arch = "aarch64"))]
use apple::run;

#[cfg(all(target_os = "macos", target_arch = "aarch64"))]
mod apple {
    use super::*;
    use std::{env, fs::File, io::{BufReader, Write}, time::Instant};
    use lwie::{attention_dispatch::{AttentionPath, KvSharing}, bpe::ByteBpe, native_model::NativeModel, text};

    fn invalid() -> io::Error { io::Error::new(io::ErrorKind::InvalidInput, USAGE) }

    fn count(value: &str) -> io::Result<usize> {
        value.parse().ok().filter(|n| (1..=1024).contains(n)).ok_or_else(invalid)
    }

    fn encode(mode: &str, value: &str, tokenizer: &ByteBpe) -> io::Result<Vec<u32>> {
        let ids = match mode {
            "--text" => text::encode(tokenizer, value)?,
            "--word" if value.bytes().all(|b| b.is_ascii_alphabetic()) => tokenizer.encode_piece(value)?,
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
        let decode_started = Instant::now();
        for step in 0..max {
            generated.push(id);
            if id == tokenizer.eos() { break; }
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
                if ids.len().checked_add(max - 1).is_none_or(|n| n > 2048) {
                    return Err(io::Error::new(io::ErrorKind::InvalidInput, "Prompt and continuation exceed 2048 tokens"));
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
        let file = File::open(path)?;
        let len = file.metadata()?.len();
        let mut reader = BufReader::new(file);
        let tokenizer = ByteBpe::from_gguf(lwie::gguf::read_tokenizer(&mut reader, len)?)?;
        let loaded = Instant::now();
        if let Some((mode, value, max)) = command {
            let ids = encode(mode, value, &tokenizer)?;
            println!("backend=LWIE/Metal gguf_bytes={len}");
            println!("input_ids={ids:?}");
            if mode != "--ids" { println!("input_text={value:?}"); }
            let capacity = ids.len().checked_add(max - 1).ok_or_else(invalid)?;
            let mut model = NativeModel::load(reader, len, capacity)?;
            if let Some(policy) = kv_sharing { model.set_kv_sharing(policy)?; }
            if let Some(path) = attention_path { model.set_attention_path(path)?; }
            model.set_blocked_prefill(blocked_prefill)?;
            model.set_hybrid_prefill(hybrid_prefill)?;
            model.set_fp16_prefill(fp16_prefill)?;
            eprintln!("load_ms={:.1}", loaded.elapsed().as_secs_f64()*1000.0);
            generate(&mut model, &tokenizer, &ids, max, true)
        } else {
            let mut model = NativeModel::load(reader, len, 2048)?;
            if let Some(policy) = kv_sharing { model.set_kv_sharing(policy)?; }
            if let Some(path) = attention_path { model.set_attention_path(path)?; }
            model.set_blocked_prefill(blocked_prefill)?;
            model.set_hybrid_prefill(hybrid_prefill)?;
            model.set_fp16_prefill(fp16_prefill)?;
            eprintln!("load_ms={:.1}; enter N TEXT, /exit to quit", loaded.elapsed().as_secs_f64()*1000.0);
            interactive(model, &tokenizer)
        }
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
