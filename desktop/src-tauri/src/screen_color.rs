use tauri::AppHandle;

#[tauri::command]
pub async fn pick_screen_color(app: AppHandle) -> Result<Option<String>, String> {
    #[cfg(target_os = "macos")]
    if crate::PERSONAL_DESKTOP {
        use block2::RcBlock;
        use objc2_app_kit::{NSColor, NSColorSampler, NSColorSpace};
        use std::cell::Cell;

        let (send, receive) = tokio::sync::oneshot::channel();
        app.run_on_main_thread(move || {
            let send = Cell::new(Some(send));
            let selected = RcBlock::new(move |color: *mut NSColor| {
                // AppKit supplies a valid borrowed color for the callback, or nil on cancel.
                let color = unsafe { color.as_ref() }
                    .and_then(|color| color.colorUsingColorSpace(&NSColorSpace::sRGBColorSpace()))
                    .map(|color| {
                        let byte = |value: f64| (value.clamp(0.0, 1.0) * 255.0).round() as u8;
                        format!(
                            "#{:02x}{:02x}{:02x}",
                            byte(color.redComponent()),
                            byte(color.greenComponent()),
                            byte(color.blueComponent())
                        )
                    });
                if let Some(send) = send.take() {
                    let _ = send.send(color);
                }
            });
            // AppKit keeps the sampler and the completion block alive through the selection.
            unsafe { NSColorSampler::new().showSamplerWithSelectionHandler(&selected) };
        })
        .map_err(|error| error.to_string())?;
        return receive.await.map_err(|error| error.to_string());
    }
    let _ = app;
    Ok(None)
}
