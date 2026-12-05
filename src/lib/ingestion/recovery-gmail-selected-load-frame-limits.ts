/** Byte limits shared by the selected-load IPC codecs and workers. */
export const selectedLoadHeaderBytes = 4 + 1 + 4 * 4;
export const maxSelectedLoadMetadataBytes = 64 * 1024;
export const maxSelectedLoadArchiveBytes = Math.floor(256 * 1024 * 1024 * 1.4);
export const maxSelectedLoadRetirementBytes = 16 * 1024;
export const selectedLoadKeyBytes = 32;
export const MAX_RECOVERY_GMAIL_SELECTED_LOAD_FRAME_BYTES =
  selectedLoadHeaderBytes +
  maxSelectedLoadMetadataBytes +
  maxSelectedLoadArchiveBytes +
  maxSelectedLoadRetirementBytes +
  selectedLoadKeyBytes;

export const selectedLoadFamilyHeaderBytes = 17;
export const maxSelectedLoadSelectorBytes = 4096;
export const maxSelectedLoadAdmissionBytes = 64 * 1024;
const familyOverhead =
  selectedLoadFamilyHeaderBytes +
  maxSelectedLoadSelectorBytes +
  maxSelectedLoadAdmissionBytes;
export const MAX_RECOVERY_GMAIL_NEXT_SELECTED_LOAD_FRAME_BYTES =
  MAX_RECOVERY_GMAIL_SELECTED_LOAD_FRAME_BYTES + familyOverhead;
export const MAX_RECOVERY_GMAIL_THIRD_SELECTED_LOAD_FRAME_BYTES =
  MAX_RECOVERY_GMAIL_NEXT_SELECTED_LOAD_FRAME_BYTES + familyOverhead;

export const thirdSelectedLoadEvidenceHeaderBytes = 13;
export const maxThirdSelectedLoadBaselineBytes = 16 * 1024 * 1024;
export const maxThirdSelectedLoadResumeIntentBytes = 8192;
export const maxThirdSelectedLoadRetrySuccessorBytes = 8192;
export const maxThirdSelectedLoadStartFrameBytes =
  thirdSelectedLoadEvidenceHeaderBytes +
  MAX_RECOVERY_GMAIL_THIRD_SELECTED_LOAD_FRAME_BYTES +
  maxThirdSelectedLoadBaselineBytes;
export const maxThirdSelectedLoadResumeFrameBytes =
  thirdSelectedLoadEvidenceHeaderBytes +
  maxThirdSelectedLoadStartFrameBytes +
  maxThirdSelectedLoadResumeIntentBytes;
export const maxThirdSelectedLoadSuccessorFrameBytes =
  thirdSelectedLoadEvidenceHeaderBytes +
  maxThirdSelectedLoadResumeFrameBytes +
  maxThirdSelectedLoadRetrySuccessorBytes;

export const thirdBackupContinuationHeaderBytes = 14;
export const maxThirdSelectedLoadBackupContinuationBytes = 8192;
export const maxThirdSelectedLoadBackupContinuationFrameBytes =
  thirdBackupContinuationHeaderBytes +
  maxThirdSelectedLoadSuccessorFrameBytes +
  maxThirdSelectedLoadBackupContinuationBytes;

export const thirdBackupNextFenceHeaderBytes = 13;
export const maxThirdSelectedLoadBackupNextFenceBytes = 8192;
export const maxThirdSelectedLoadBackupNextFenceFrameBytes =
  thirdBackupNextFenceHeaderBytes +
  maxThirdSelectedLoadBackupContinuationFrameBytes +
  maxThirdSelectedLoadBackupNextFenceBytes;
