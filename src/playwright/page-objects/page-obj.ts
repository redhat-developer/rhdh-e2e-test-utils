export const HOME_PAGE_COMPONENTS = {
  accordion: '[class*="Accordion-root"], [class*="accordion"]',
  card: '[class*="Card-root"], [class*="card"]',
};

export const SEARCH_OBJECTS_COMPONENTS = {
  ariaLabelSearch: 'input[aria-label="Search"]',
  placeholderSearch: 'input[placeholder="Search"]',
};

export const CATALOG_IMPORT_COMPONENTS = {
  componentURL: 'input[name="url"]',
};

export const KUBERNETES_COMPONENTS = {
  accordion: '[class*="Accordion-root"], [class*="accordion"]',
  statusOk: 'span[aria-label="Status ok"]',
  podLogs: 'label[aria-label="get logs"]',
  snackbarContent: '[class*="SnackbarContent-message"], [role="status"]',
};

export const BACKSTAGE_SHOWCASE_COMPONENTS = {
  tableNextPage: 'button[aria-label="Next Page"]',
  tablePreviousPage: 'button[aria-label="Previous Page"]',
  tableLastPage: 'button[aria-label="Last Page"]',
  tableFirstPage: 'button[aria-label="First Page"]',
  tableRows: "table tbody tr",
  tablePageSelectBox:
    '[class*="TablePagination-input"], [aria-label*="page" i]',
};

export const SETTINGS_PAGE_COMPONENTS = {
  userSettingsMenu: 'button[data-testid="user-settings-menu"]',
  signOut: 'li[data-testid="sign-out"]',
};

export const ROLES_PAGE_COMPONENTS = {
  editRole: (name: string) => `button[data-testid="edit-role-${name}"]`,
  deleteRole: (name: string) => `button[data-testid="delete-role-${name}"]`,
};

export const DELETE_ROLE_COMPONENTS = {
  roleName: 'input[name="delete-role"]',
};

export const ROLE_OVERVIEW_COMPONENTS_TEST_ID = {
  updatePolicies: "update-policies",
  updateMembers: "update-members",
};
