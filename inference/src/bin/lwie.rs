use std::{io, process::ExitCode};

const USAGE: &str = "Usage: lwie MODEL.gguf (--word hello | --ids ID,ID,...)";

fn parse_tokens(mode: &str, value: &str, tokenizer: &lwie::bpe::ByteBpe) -> io::Result<Vec<u32>> {
    let invalid = || io::Error::new(io::ErrorKind::InvalidInput, USAGE);
    match mode {
        "--word" if !value.is_empty() && value.bytes().all(|byte| byte.is_ascii_alphabetic()) => {
            // A plain ASCII word is a single Qwen3.5 pre-tokenization piece.
            // No chat template, whitespace or automatic BOS is inserted.
            tokenizer.encode_piece(value)
        }
        "--ids" => value.split(',').map(|piece| {
            let id: u32 = piece.parse().map_err(|_| invalid())?;
            if u64::from(id) >= lwie::qwen35::VOCABULARY { return Err(invalid()); }
            Ok(id)
        }).collect(),
        _ => Err(invalid()),
    }
}

#[cfg(all(target_os = "macos", target_arch = "aarch64"))]
fn run() -> io::Result<()> {
    use std::{env, fs::File, io::BufReader};
    let mut args = env::args_os().skip(1);
    let invalid = || io::Error::new(io::ErrorKind::InvalidInput, USAGE);
    let path = args.next().ok_or_else(invalid)?;
    if path == "--help" || path == "-h" {
        println!("{USAGE}");
        return Ok(());
    }
    let mode = args.next().and_then(|v| v.into_string().ok()).ok_or_else(invalid)?;
    let value = args.next().and_then(|v| v.into_string().ok()).ok_or_else(invalid)?;
    if args.next().is_some() { return Err(invalid()); }

    let file = File::open(path)?;
    let len = file.metadata()?.len();
    let mut reader = BufReader::new(file);
    let tokenizer = lwie::bpe::ByteBpe::from_gguf(lwie::gguf::read_tokenizer(&mut reader, len)?)?;
    let ids = parse_tokens(&mode, &value, &tokenizer)?;
    println!("backend=LWIE/Metal gguf_bytes={len}");
    println!("input_ids={ids:?}");
    let mut model = lwie::native_model::NativeModel::load(reader, len, ids.len())?;
    let id = model.greedy(&ids)?;
    println!("output_id={id}");
    match tokenizer.decode_bytes(id) {
        Ok(bytes) => {
            let hex: Vec<_> = bytes.iter().map(|b| format!("{b:02x}")).collect();
            println!("output_hex={}", hex.join(""));
            if let Ok(text) = std::str::from_utf8(&bytes) {
                println!("output_text={text:?}");
            }
        }
        Err(error) => println!("output_bytes_unavailable={error}"),
    }
    Ok(())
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

#[cfg(test)]
mod tests {
    use super::*;
    use lwie::{bpe::ByteBpe, gguf::TokenizerData};

    #[test]
    fn word_and_explicit_ids_agree_for_a_single_segment() {
        let tokenizer = ByteBpe::from_gguf(TokenizerData {
            tokens: ["a", "b", "ab", "<eos>"].into_iter().map(str::to_owned).collect(),
            token_types: vec![1, 1, 1, 3],
            merges: vec!["a b".into()],
            eos: 3,
        }).unwrap();
        assert_eq!(parse_tokens("--word", "ab", &tokenizer).unwrap(), vec![2]);
        assert_eq!(parse_tokens("--ids", "2,3", &tokenizer).unwrap(), vec![2, 3]);
        assert!(parse_tokens("--word", "a b", &tokenizer).is_err());
        assert!(parse_tokens("--ids", "248320", &tokenizer).is_err());
        assert!(parse_tokens("--ids", "", &tokenizer).is_err());
    }
}
