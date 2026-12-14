import { HOME_PAGE_COMPONENTS } from "../page-objects/page-obj.js";
import { UIhelper } from "../helpers/ui-helper.js";
import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";

export class HomePage {
  private page: Page;
  private uiHelper: UIhelper;

  constructor(page: Page) {
    this.page = page;
    this.uiHelper = new UIhelper(page);
  }
  async verifyQuickSearchBar(text: string) {
    const searchBar = this.page.getByLabel("Search", { exact: true });
    await searchBar.waitFor();
    await searchBar.fill("");
    await searchBar.pressSequentially(text);
    await searchBar.press("Enter");
    await this.uiHelper.verifyLink(text);
  }

  async verifyQuickAccess(
    section: string,
    quickAccessItem: string,
    expand = false,
  ) {
    const sectionLocator = this.page
      .locator(HOME_PAGE_COMPONENTS.accordion)
      .filter({ hasText: section });
    await expect(sectionLocator).toBeVisible();

    if (expand) {
      await sectionLocator.click();
    }

    const itemLocator = sectionLocator
      .getByRole("link")
      .filter({ hasText: quickAccessItem });

    await expect(itemLocator).toBeVisible();
  }

  async verifyVisitedCardContent(section: string) {
    const sectionLocator = this.page
      .locator(HOME_PAGE_COMPONENTS.card)
      .filter({ hasText: section });
    await expect(sectionLocator).toBeVisible();

    const itemLocator = sectionLocator.getByRole("listitem");
    await expect(itemLocator.first()).toBeVisible();
  }
}
