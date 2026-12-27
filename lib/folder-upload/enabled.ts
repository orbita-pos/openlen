/** `OPENLEN_FOLDER_UPLOAD=0` turns off uploading a folder from Len Desktop. */
export const folderUploadEnabled = (): boolean => process.env.OPENLEN_FOLDER_UPLOAD !== "0";
