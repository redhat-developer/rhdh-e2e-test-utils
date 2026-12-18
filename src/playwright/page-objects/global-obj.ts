export const WAIT_OBJECTS = {
  progressBar: '[role="progressbar"]',
  // Prefer the common MUI button progress indicator class (avoid locator unions).
  buttonSpinner: '[class*="ButtonSpinner"]',
  alertSpinner: '[class*="AlertSpinner"]',
};

export const UI_HELPER_ELEMENTS = {
  rowByText: (text: string) => `tr:has(:text-is("${text}"))`,
};
