//! Apple Silicon resident session. Only an explicit load opens the model and
//! allocates Metal resources; each successful step waits once for GPU readback.

use std::{ffi::c_void, mem::size_of, io::{self, Read, Seek, SeekFrom}, ptr, slice};
use crate::{
    attention_inputs::text_rotation,
    forward::DecodeDispatch,
    gguf,
    metal::Slice,
    model_bindings::Bindings,
    native_encoder::{MetalEncoder, OwnedMetal, Pipelines, setup_error},
    qwen35::VOCABULARY,
};

extern "C" {
    fn lwie_metal_device() -> *const c_void;
    fn lwie_metal_max_buffer(device: *const c_void) -> usize;
    fn lwie_metal_working_set(device: *const c_void) -> u64;
    fn lwie_metal_queue(device: *const c_void) -> *const c_void;
    fn lwie_metal_shared_buffer(device: *const c_void, len: usize) -> *const c_void;
    fn lwie_metal_buffer_range(buffer: *const c_void, offset: usize, len: usize) -> *mut u8;
    fn lwie_metal_begin(queue: *const c_void, cb: *mut *const c_void, ce: *mut *const c_void) -> i32;
    fn lwie_metal_end(encoder: *const c_void);
    fn lwie_metal_submit(command: *const c_void, error: *mut u8, capacity: usize) -> i32;
}

pub struct NativeModel {
    bindings: Bindings,
    dispatch: DecodeDispatch,
    queue: OwnedMetal,
    pipelines: Pipelines,
    buffers: Vec<OwnedMetal>,
    handles: Vec<*const c_void>,
    position: usize,
    poisoned: bool,
}

impl NativeModel {
    /// Load the supported GGUF into shared GPU-visible memory. Read directly
    /// into resident buffers, without a second copy of the complete model.
    pub fn load<R: Read + Seek>(mut reader: R, file_len: u64, capacity: usize) -> io::Result<Self> {
        reader.seek(SeekFrom::Start(0))?;
        let directory = gguf::inspect(&mut reader, file_len)?;
        let device = object(unsafe { lwie_metal_device() }, "No Apple Silicon Metal device")?;
        let limit = unsafe { lwie_metal_max_buffer(device.0) };
        let bindings = Bindings::new(&directory, capacity, limit.min(isize::MAX as usize))?;
        let bytes = bindings.buffer_lengths().iter().try_fold(0_u64, |sum, &len| {
            sum.checked_add(len as u64).ok_or_else(|| io::Error::other("Metal memory total overflow"))
        })?;
        let recommended = unsafe { lwie_metal_working_set(device.0) };
        if recommended != 0 && bytes > recommended {
            return Err(io::Error::other(format!(
                "LWIE needs {bytes} resident bytes; Metal recommends at most {recommended}"
            )));
        }
        let dispatch = DecodeDispatch::new(&bindings, 1e-6)?;
        let pipelines = unsafe { Pipelines::compile(device.0)? };
        let queue = object(unsafe { lwie_metal_queue(device.0) }, "Couldn't create Metal queue")?;
        let mut buffers = Vec::with_capacity(bindings.buffer_lengths().len());
        for &len in bindings.buffer_lengths() {
            buffers.push(object(
                unsafe { lwie_metal_shared_buffer(device.0, len) },
                "Couldn't allocate shared Metal memory",
            )?);
        }
        for item in bindings.uploads() {
            reader.seek(SeekFrom::Start(item.source_offset))?;
            reader.read_exact(buffer_bytes(&mut buffers, item.destination, item.byte_len)?)?;
        }
        let rotation = bindings.workspace.rotation();
        let data = buffer_bytes(&mut buffers, rotation.start, rotation.byte_len)?;
        for (position, row) in data.chunks_exact_mut(crate::attention_inputs::ROTARY_PAIRS * 2 * size_of::<f32>()).enumerate() {
            for (dest, value) in row.chunks_exact_mut(4).zip(text_rotation(position as u32).into_iter().flatten()) {
                dest.copy_from_slice(&value.to_le_bytes());
            }
        }

        let handles = buffers.iter().map(|object| object.0).collect();
        let mut model = Self { bindings, dispatch, queue, pipelines, buffers, handles, position: 0, poisoned: false };
        model.reset()?;
        Ok(model)
    }

    /// The previous synchronous submission has completed before this method
    /// can borrow the model. Inactive KV slots need not be cleared.
    pub fn reset(&mut self) -> io::Result<()> {
        self.poisoned = true;
        for range in self.bindings.reset_ranges() {
            buffer_bytes(&mut self.buffers, range.start, range.byte_len)?.fill(0);
        }
        self.position = 0;
        self.poisoned = false;
        Ok(())
    }

    /// Process all provided IDs in order, projecting logits only for the last.
    /// This keeps prompt processing and state updates on-device and returns only
    /// the first greedy continuation ID. Pass that ID in a subsequent step.
    pub fn greedy(&mut self, tokens: &[u32]) -> io::Result<u32> {
        let end = self.position.checked_add(tokens.len());
        let Some(end) = end.filter(|&end| end <= self.bindings.workspace.capacity()) else {
            return Err(io::Error::new(io::ErrorKind::InvalidInput, "Decode context capacity exceeded"));
        };
        let Some((&last, prefix)) = tokens.split_last() else {
            return Err(io::Error::new(io::ErrorKind::InvalidInput, "Expected at least one token"));
        };
        if self.poisoned {
            return Err(io::Error::other("Reset the session after a failed Metal submission"));
        }
        if tokens.iter().any(|&id| u64::from(id) >= VOCABULARY) {
            return Err(io::Error::new(io::ErrorKind::InvalidInput, "Token outside the supported vocabulary"));
        }

        let command = Pending::begin(&self.queue)?;
        {
            // The buffers match the validated binding plan. All are retained
            // until the synchronous command completes; this is its sole encoder.
            let mut encoder = unsafe { MetalEncoder::new(command.encoder.0, &self.pipelines, &self.handles)? };
            for (offset, &token) in prefix.iter().enumerate() {
                self.dispatch.encode_token(&mut encoder, &self.bindings, self.position + offset, token)?;
            }
            self.dispatch.encode_greedy(&mut encoder, &self.bindings, end - 1, last)?;
        }
        self.poisoned = true;
        command.finish()?;
        let token = buffer_bytes(&mut self.buffers, self.bindings.workspace.output().token, 4)?;
        let id = u32::from_le_bytes([token[0], token[1], token[2], token[3]]);
        if u64::from(id) >= VOCABULARY {
            return Err(io::Error::other("Metal output had no valid greedy token"));
        }
        self.position = end;
        self.poisoned = false;
        Ok(id)
    }
}

fn object(raw: *const c_void, message: &'static str) -> io::Result<OwnedMetal> {
    if raw.is_null() { Err(io::Error::other(message)) } else { Ok(OwnedMetal(raw)) }
}

fn buffer_bytes(buffers: &mut [OwnedMetal], where_: Slice, len: usize) -> io::Result<&mut [u8]> {
    let checked = || io::Error::new(io::ErrorKind::InvalidInput, "Invalid shared Metal buffer range");
    let buffer = buffers.get_mut(where_.buffer).ok_or_else(checked)?;
    let raw = unsafe { lwie_metal_buffer_range(buffer.0, where_.byte_offset, len) };
    if raw.is_null() || len > isize::MAX as usize { return Err(checked()); }
    // The Rust borrow prevents another CPU access. Caller is in setup or has
    // synchronously completed the command that wrote these bytes.
    Ok(unsafe { slice::from_raw_parts_mut(raw, len) })
}

struct Pending {
    buffer: OwnedMetal,
    encoder: OwnedMetal,
    ended: bool,
}

impl Pending {
    fn begin(queue: &OwnedMetal) -> io::Result<Self> {
        let mut buffer = OwnedMetal(ptr::null());
        let mut encoder = OwnedMetal(ptr::null());
        if unsafe { lwie_metal_begin(queue.0, &mut buffer.0, &mut encoder.0) } != 0 {
            return Err(io::Error::other("Couldn't begin the Metal command"));
        }
        Ok(Self { buffer, encoder, ended: false })
    }

    fn finish(mut self) -> io::Result<()> {
        self.end();
        let mut error = [0; 1024];
        if unsafe { lwie_metal_submit(self.buffer.0, error.as_mut_ptr(), error.len()) } != 0 {
            return Err(setup_error("Metal command", &error));
        }
        Ok(())
    }

    fn end(&mut self) {
        if !self.ended {
            unsafe { lwie_metal_end(self.encoder.0) };
            self.ended = true;
        }
    }
}

impl Drop for Pending {
    fn drop(&mut self) { self.end(); }
}
