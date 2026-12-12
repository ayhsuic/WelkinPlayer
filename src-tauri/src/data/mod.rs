// Copyright 2026 Atemukesu
// SPDX-License-Identifier: GPL-3.0-only

//! Data layer: configured sources, the local/WebDAV backend abstraction, the
//! WebDAV client, audio metadata parsing, and the small persisted documents
//! (resume point, sort keys) that belong to the library rather than the UI.

pub mod backend;
pub mod dav;
pub mod metadata;
pub mod resume;
pub mod sort;
pub mod sources;
