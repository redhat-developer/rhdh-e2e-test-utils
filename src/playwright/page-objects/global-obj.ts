export const WAIT_OBJECTS = {
  progressBar: '[role="progressbar"]',
  buttonSpinner: '[class*="ButtonSpinner"], [class*="ButtonIconSpinner"]',
  alertSpinner: '[class*="AlertSpinner"]',
};

export const UI_HELPER_ELEMENTS = {
  rowByText: (text: string) => `tr:has(:text-is("${text}"))`,
};
