export const READ_ONLY_ERROR_MESSAGE =
  'انتهى الترخيص، جدد للمتابعة. البرنامج حالياً في وضع القراءة فقط ولا يمكن حفظ تعديلات.';

let licenseReadOnlyFlag = false;

export function setLicenseReadOnly(flag: boolean): void {
  licenseReadOnlyFlag = Boolean(flag);
}

export function isLicenseReadOnly(): boolean {
  return licenseReadOnlyFlag;
}

export function assertNotReadOnly(): void {
  if (licenseReadOnlyFlag) {
    throw new Error(READ_ONLY_ERROR_MESSAGE);
  }
}
