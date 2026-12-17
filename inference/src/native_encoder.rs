//! Apple Silicon implementation of the borrowed Metal encoder contract.
//! Allocation, pipeline compilation and command-buffer submission are separate.

use std::{ffi::c_void, io, ptr};
use crate::metal::{Encoder, Kernel, Slice};

#[repr(C)]
#[derive(Clone, Copy)]
struct Binding {
    buffer: *const c_void,
    offset: usize,
}

extern "C" {
    fn lwie_metal_dispatch(
        encoder: *const c_void, pipeline: *const c_void, groups: u32, threads: u32,
        bindings: *const Binding, count: usize, bytes: *const u8, length: usize,
    ) -> i32;
    fn lwie_metal_buffer_barrier(encoder: *const c_void);
}

pub(crate) struct Pipelines {
    pub q8_matvec: *const c_void,
    pub prepare_heads: *const c_void,
    pub attention: *const c_void,
    pub convolution: *const c_void,
    pub delta_inputs: *const c_void,
    pub delta_step: *const c_void,
    pub delta_output: *const c_void,
}

impl Pipelines {
    fn get(&self, kernel: Kernel) -> *const c_void {
        match kernel {
            Kernel::Q8MatVec => self.q8_matvec,
            Kernel::PrepareHeads => self.prepare_heads,
            Kernel::Attention => self.attention,
            Kernel::Convolution => self.convolution,
            Kernel::DeltaInputs => self.delta_inputs,
            Kernel::DeltaStep => self.delta_step,
            Kernel::DeltaOutput => self.delta_output,
        }
    }
}

pub(crate) struct MetalEncoder<'a> {
    encoder: *const c_void,
    pipelines: &'a Pipelines,
    buffers: &'a [*const c_void],
}

impl<'a> MetalEncoder<'a> {
    /// # Safety
    /// The caller must exclusively own an active compute encoder and keep all
    /// typed Metal objects alive until encoding ends. The command buffer must
    /// retain referenced resources through completion, or the caller must.
    /// Only dispatch validated schedules: each range must cover the shader's
    /// access, have suitable alignment and obey the shader's aliasing rules.
    pub(crate) unsafe fn new(
        encoder: *const c_void, pipelines: &'a Pipelines, buffers: &'a [*const c_void],
    ) -> io::Result<Self> {
        if encoder.is_null() {
            return Err(io::Error::new(io::ErrorKind::InvalidInput, "Missing Metal encoder"));
        }
        Ok(Self { encoder, pipelines, buffers })
    }
}

impl Encoder for MetalEncoder<'_> {
    fn dispatch(
        &mut self, kernel: Kernel, threadgroups: u32, threads_per_group: u32,
        buffers: &[Slice], inline: Option<(usize, &[u8])>,
    ) -> io::Result<()> {
        // Current kernels take at most six buffers; no allocation per dispatch.
        let mut bindings = [Binding { buffer: ptr::null(), offset: 0 }; 6];
        let invalid = || io::Error::new(io::ErrorKind::InvalidInput, "Invalid Metal binding");
        if buffers.len() > bindings.len() {
            return Err(invalid());
        }
        for (binding, slice) in bindings.iter_mut().zip(buffers) {
            *binding = Binding {
                buffer: *self.buffers.get(slice.buffer).ok_or_else(invalid)?,
                offset: slice.byte_offset,
            };
        }
        let (bytes, length) = match inline {
            None => (ptr::null(), 0),
            Some((index, data)) if index == buffers.len() && matches!(data.len(), 4 | 8) =>
                (data.as_ptr(), data.len()),
            Some(_) => return Err(invalid()),
        };

        // Metal synchronously copies the inline bytes; both stack arrays stay
        // live for the call. Object and range validity is the caller's invariant.
        let status = unsafe {
            lwie_metal_dispatch(
                self.encoder, self.pipelines.get(kernel), threadgroups, threads_per_group,
                bindings.as_ptr(), buffers.len(), bytes, length,
            )
        };
        match status {
            0 => Ok(()),
            1 => Err(io::Error::new(io::ErrorKind::InvalidInput, "Invalid Metal pipeline geometry")),
            2 => Err(invalid()),
            _ => Err(io::Error::other("Unexpected Metal bridge status")),
        }
    }

    fn buffer_barrier(&mut self) -> io::Result<()> {
        // Encodes a GPU-side dependency without committing or waiting.
        unsafe { lwie_metal_buffer_barrier(self.encoder) };
        Ok(())
    }
}
