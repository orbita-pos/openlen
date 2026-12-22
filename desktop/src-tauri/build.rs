fn main() {
    // Named here, each command needs a permission: only the windows of `capabilities/` can call it.
    let commands = tauri_build::AppManifest::new().commands(&[
        "start_run",
        "cancel_run",
        "decide_permission",
        "list_threads",
        "read_thread",
        "rename_thread",
        "delete_thread",
        "sign_in",
        "cancel_sign_in",
        "read_project",
        "watch_openlen",
        "connect_openlen",
        "skip_openlen",
        "accept_billing",
        "pays_apart",
        "open_folder",
        "read_models",
        "pick_files",
        "paste_file",
        "watch_drags",
        "read_folders",
        "pick_folder",
        "leave_folder",
        "open_terminal",
        "write_terminal",
        "size_terminal",
        "painted_terminal",
        "close_terminal",
    ]);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(commands)).expect("build")
}
