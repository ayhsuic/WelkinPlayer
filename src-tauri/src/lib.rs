// Copyright 2026 Atemukesu
// SPDX-License-Identifier: GPL-3.0-only

mod commands;
mod core;
mod data;
mod platform;
mod streaming;

// Smart-transition analysis decodes audio through the playback source layer, so
// it shares the desktop/Android configuration of the playback engine.
#[cfg(any(desktop, target_os = "android"))]
mod analysis;

// The Rust playback engine runs on desktop and Android. Both use `rodio` +
// `cpal` (WASAPI / CoreAudio / ALSA on desktop, Oboe / AAudio on Android), so
// decoding and output never touch the webview or hand-written JNI.
#[cfg(any(desktop, target_os = "android"))]
mod playback;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    core::logging::init();

    // Android has no keyring backend; install the Keystore-backed one before
    // anything touches the keychain. A failure is recorded so the WebDAV
    // commands report an unavailable keychain instead of silently writing to
    // keyring's non-persistent mock store.
    #[cfg(target_os = "android")]
    commands::webdav::set_keychain_init_error(platform::android::initialize_keychain());

    // Tauri 3 selects the webview runtime at startup; Android uses the system
    // webview through wry.
    let builder = tauri::Builder::default().runtime(tauri_runtime_wry::Wry::default());

    builder
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_store::Builder::new().build())
        .manage(platform::media_control::MediaControlState::default())
        .setup(|app| {
            #[cfg(any(desktop, target_os = "android"))]
            {
                app.manage(commands::smart_transition::TransitionJobs::default());
            }
            // Apply signed updates from GitHub Releases. macOS/Windows use the
            // Tauri updater plugin (in-app auto-install); Android and Linux query
            // GitHub directly and open the release page, so they need neither the
            // plugin nor the pending-update state.
            #[cfg(any(target_os = "macos", target_os = "windows"))]
            {
                if let Err(error) = app
                    .handle()
                    .plugin(tauri_plugin_updater::Builder::new().build())
                {
                    log::error!("failed to initialize updater plugin: {error}");
                }
                app.manage(commands::update::desktop::PendingUpdate::default());
            }

            // Mint the per-install identifier on first launch so it is stable
            // from the very first run; later launches just read it back.
            match commands::sponsor::get_install_id() {
                Ok(status) if status.available => {}
                Ok(status) => log::warn!(
                    "install identifier unavailable at startup: {}",
                    status
                        .warning
                        .as_deref()
                        .unwrap_or("unknown keychain error")
                ),
                Err(error) => log::warn!("failed to prepare install identifier: {error}"),
            }

            // Let the webview load cached cover thumbnails as plain asset URLs.
            commands::media::allow_cache_dir(app.handle());
            match streaming::state::start(app.handle().clone()) {
                Ok(stream_state) => {
                    // The playback engine decodes in Rust and reads the
                    // stream/manual caches directly; it shares their handles.
                    #[cfg(any(desktop, target_os = "android"))]
                    let engine = playback::engine::start(
                        app.handle().clone(),
                        stream_state.cache.clone(),
                        stream_state.manual.clone(),
                    );
                    // The playback context (queue / shuffle / repeat) is owned
                    // by Rust so playback survives a dead or throttled webview.
                    // It wraps the engine and drives it directly. Build its clone
                    // *before* moving `engine` into Tauri state, so the original
                    // engine stays alive for the whole process (dropping it would
                    // run `Engine::drop`, which stops the worker).
                    #[cfg(any(desktop, target_os = "android"))]
                    let context =
                        playback::context::PlaybackContext::new(engine.clone(), app.handle().clone());
                    #[cfg(any(desktop, target_os = "android"))]
                    if !app.manage(engine) {
                        log::error!(
                            "playback: Engine was already managed; the newly started worker was dropped"
                        );
                    }
                    app.manage(stream_state);
                    #[cfg(any(desktop, target_os = "android"))]
                    if !app.manage(context) {
                        log::error!("playback: PlaybackContext was already managed");
                    }
                    // Drain the native Android MediaSession action queue from a
                    // Rust timer (the webview cannot be relied on to poll).
                    #[cfg(any(desktop, target_os = "android"))]
                    playback::context::start_media_control_poller(app.handle().clone());
                }
                Err(error) => log::error!("failed to initialize streaming caches: {error}"),
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::ping,
            commands::echo,
            commands::log_message,
            platform::fonts::list_system_fonts,
            commands::webdav::load_source_password,
            commands::webdav::save_source_password,
            commands::webdav::delete_source_password,
            commands::webdav::webdav_url_risk,
            commands::sources::pick_local_folder,
            commands::sources::local_file_access_granted,
            commands::sources::request_local_file_access,
            commands::sources::list_source_audio,
            commands::sources::list_source_directory,
            commands::sources::list_source_audio_under,
            commands::sources::test_source_connection,
            commands::sources::test_source_write,
            commands::sponsor::get_install_id,
            commands::sponsor::build_sponsor_claim,
            // macOS/Windows install updates in-app through the Tauri updater.
            #[cfg(any(target_os = "macos", target_os = "windows"))]
            commands::update::check_update,
            #[cfg(any(target_os = "macos", target_os = "windows"))]
            commands::update::install_update,
            #[cfg(target_os = "android")]
            commands::update::check_update,
            commands::license::activate_pro,
            commands::license::get_pro_status,
            commands::profile::load_local_profile,
            commands::profile::load_remote_profile,
            commands::profile::save_profile,
            commands::neteasecover::netease_search_songs,
            commands::neteasecover::netease_fetch_cover,
            commands::qqcover::qq_search_songs,
            commands::qqcover::qq_fetch_cover,
            commands::covers::upload_playlist_cover,
            commands::covers::resolve_playlist_covers,
            commands::covers::delete_playlist_cover,
            commands::editor::read_track_tags,
            commands::editor::edit_track_metadata,
            data::resume::load_local_playback,
            data::resume::load_remote_playback,
            data::resume::save_playback,
            commands::media::read_track_metadata,
            commands::media::read_track_metadata_batch,
            commands::media::download_track_metadata,
            commands::media::probe_track,
            commands::media::read_track_lyrics,
            commands::media::get_cached_lyrics,
            core::compat::lyric_http_get,
            commands::lyrics::lyric_sidecar_path,
            commands::lyrics::save_track_lyrics,
            commands::media::get_cached_metadata,
            commands::media::get_cover,
            commands::media::get_cached_cover,
            commands::media::load_cached_tracks,
            commands::media::cover_path,
            commands::media::get_cache_dir,
            commands::media::set_cache_dir,
            data::sort::load_sort_readings,
            data::sort::save_sort_readings,
            commands::media::load_library_cache,
            commands::media::save_library_cache,
            commands::media::refresh_source_library,
            streaming::state::prefetch_track,
            streaming::state::report_stream_progress,
            streaming::state::stream_progress,
            streaming::state::pin_track,
            streaming::state::unpin_track,
            streaming::state::cache_status,
            streaming::state::cache_usage,
            streaming::state::network_status,
            streaming::state::get_cache_config,
            streaming::state::set_stream_cache_enabled,
            streaming::state::set_prefetch_seconds,
            streaming::state::set_max_concurrent_downloads,
            streaming::state::clear_cache,
            #[cfg(any(desktop, target_os = "android"))]
            playback::commands::audio_load,
            #[cfg(any(desktop, target_os = "android"))]
            playback::commands::audio_play,
            #[cfg(any(desktop, target_os = "android"))]
            playback::commands::audio_pause,
            #[cfg(any(desktop, target_os = "android"))]
            playback::commands::audio_seek,
            #[cfg(any(desktop, target_os = "android"))]
            playback::commands::audio_set_volume,
            #[cfg(any(desktop, target_os = "android"))]
            playback::commands::audio_set_mute,
            #[cfg(any(desktop, target_os = "android"))]
            playback::commands::audio_set_speed,
            #[cfg(any(desktop, target_os = "android"))]
            playback::commands::audio_device_info,
            #[cfg(any(desktop, target_os = "android"))]
            playback::commands::audio_devices,
            #[cfg(any(desktop, target_os = "android"))]
            playback::commands::audio_set_device,
            #[cfg(any(desktop, target_os = "android"))]
            playback::commands::audio_set_quality,
            #[cfg(any(desktop, target_os = "android"))]
            playback::commands::audio_set_equalizer,
            #[cfg(any(desktop, target_os = "android"))]
            playback::commands::audio_get_equalizer,
            #[cfg(any(desktop, target_os = "android"))]
            playback::commands::audio_set_effects,
            #[cfg(any(desktop, target_os = "android"))]
            playback::commands::audio_get_effects,
            #[cfg(any(desktop, target_os = "android"))]
            playback::commands::audio_set_limiter,
            #[cfg(any(desktop, target_os = "android"))]
            playback::commands::audio_get_limiter,
            #[cfg(any(desktop, target_os = "android"))]
            playback::commands::audio_stop,
            #[cfg(any(desktop, target_os = "android"))]
            playback::commands::audio_state,
            #[cfg(any(desktop, target_os = "android"))]
            playback::commands_context::playback_set_queue,
            playback::commands_context::playback_reorder,
            playback::commands_context::playback_play_next,
            #[cfg(any(desktop, target_os = "android"))]
            playback::commands_context::playback_select,
            #[cfg(any(desktop, target_os = "android"))]
            playback::commands_context::playback_toggle,
            #[cfg(any(desktop, target_os = "android"))]
            playback::commands_context::playback_play,
            #[cfg(any(desktop, target_os = "android"))]
            playback::commands_context::playback_pause,
            #[cfg(any(desktop, target_os = "android"))]
            playback::commands_context::playback_next,
            #[cfg(any(desktop, target_os = "android"))]
            playback::commands_context::playback_previous,
            #[cfg(any(desktop, target_os = "android"))]
            playback::commands_context::playback_toggle_shuffle,
            #[cfg(any(desktop, target_os = "android"))]
            playback::commands_context::playback_set_shuffle,
            #[cfg(any(desktop, target_os = "android"))]
            playback::commands_context::playback_cycle_repeat,
            core::compat::playback_set_repeat,
            #[cfg(any(desktop, target_os = "android"))]
            playback::commands_context::playback_restore,
            #[cfg(any(desktop, target_os = "android"))]
            playback::commands_context::playback_state,
            #[cfg(any(desktop, target_os = "android"))]
            playback::commands_context::playback_set_transition_plans,
            #[cfg(any(desktop, target_os = "android"))]
            playback::commands_context::playback_clear_transition_plans,
            platform::media_control::media_control_update,
            platform::media_control::media_control_position,
            platform::media_control::media_control_clear,
            platform::media_control::media_control_take_control,
            #[cfg(any(desktop, target_os = "android"))]
            commands::smart_transition::smart_transition_analyze,
            #[cfg(any(desktop, target_os = "android"))]
            commands::smart_transition::smart_transition_load,
            #[cfg(any(desktop, target_os = "android"))]
            commands::smart_transition::smart_transition_plans,
            #[cfg(any(desktop, target_os = "android"))]
            commands::smart_transition::smart_transition_delete,
            #[cfg(any(desktop, target_os = "android"))]
            commands::smart_transition::smart_transition_cancel
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                #[cfg(any(desktop, target_os = "android"))]
                if let Some(engine) = app.try_state::<playback::engine::Engine>() {
                    engine.shutdown();
                }
            }
        });
}
