import type { Locator, Page } from "@playwright/test";
import { expect } from "@playwright/test";
import {
  UI_HELPER_ELEMENTS,
  WAIT_OBJECTS,
} from "../page-objects/global-obj.js";
import type { SidebarTabs } from "./navbar.js";

export class UIhelper {
  private page: Page;

  constructor(page: Page) {
    this.page = page;
  }

  /** Wait until loading indicators stay clear briefly (avoids empty-DOM races). */
  async waitForLoad(timeout = 120000) {
    await this.page.waitForLoadState("domcontentloaded");

    const pollIntervalMs = 250;
    const stableMs = 1000;
    const deadline = Date.now() + timeout;
    let clearStartedAt: number | undefined;

    while (Date.now() < deadline) {
      if (await this.isAnyLoadingIndicatorVisible()) {
        clearStartedAt = undefined;
      } else if (clearStartedAt === undefined) {
        clearStartedAt = Date.now();
      } else if (Date.now() - clearStartedAt >= stableMs) {
        return;
      }
      await this.page.waitForTimeout(pollIntervalMs);
    }

    throw new Error(
      `waitForLoad timed out after ${timeout}ms waiting for loading indicators to clear`,
    );
  }

  private async isAnyLoadingIndicatorVisible(): Promise<boolean> {
    for (const item of Object.values(WAIT_OBJECTS)) {
      const matches = this.page.locator(item);
      const count = await matches.count();
      for (let i = 0; i < count; i++) {
        if (
          await matches
            .nth(i)
            .isVisible()
            .catch(() => false)
        ) {
          return true;
        }
      }
    }
    return false;
  }

  /** Alias for {@link waitForLoad}. */
  async waitForAppReady(timeout = 120000) {
    await this.waitForLoad(timeout);
  }

  /**
   * Closes the quickstart drawer when the "Hide" button is visible (RHDH quickstart plugin),
   * so it does not cover catalog or other UI under test.
   */
  async dismissQuickstartIfVisible(options?: { waitHiddenMs?: number }) {
    const waitHiddenMs = options?.waitHiddenMs ?? 5000;
    const quickstartHide = this.page.getByRole("button", { name: "Hide" });
    if (await quickstartHide.isVisible()) {
      await quickstartHide.click();
      await quickstartHide.waitFor({
        state: "hidden",
        timeout: waitHiddenMs,
      });
    }
  }

  async verifyComponentInCatalog(kind: string, expectedRows: string[]) {
    await this.openSidebar("Catalog");
    await this.selectMuiBox("Kind", kind);
    await this.verifyRowsInTable(expectedRows);
  }

  getSideBarMenuItem(menuItem: string): Locator {
    return this.page.getByTestId("login-button").getByText(menuItem);
  }

  async fillTextInputByLabel(label: string, text: string) {
    await this.page.getByLabel(label).fill(text);
  }

  /**
   * Fills the search input with the provided text.
   *
   * @param searchText - The text to be entered into the search input field.
   */
  async searchInputPlaceholder(searchText: string) {
    await this.page
      .getByPlaceholder("Search", { exact: true })
      .fill(searchText);
  }

  async searchInputAriaLabel(searchText: string) {
    await this.page.getByLabel("Search", { exact: true }).fill(searchText);
  }

  async pressTab() {
    await this.page.keyboard.press("Tab");
  }

  async checkCheckbox(text: string) {
    const locator = this.page.getByRole("checkbox", {
      name: text,
    });
    await locator.check();
  }

  async uncheckCheckbox(text: string) {
    const locator = this.page.getByRole("checkbox", {
      name: text,
    });
    await locator.uncheck();
  }

  async clickButton(
    label: string | RegExp,
    options: { exact?: boolean; force?: boolean } = {
      exact: true,
      force: false,
    },
  ) {
    const button = this.page
      .getByRole("button", { name: label, exact: options.exact })
      .first();
    await button.click({ force: options.force });

    return button;
  }

  async clickBtnByTitleIfNotPressed(title: string) {
    const button = this.page.getByRole("button", { name: title });
    const isPressed = await button.getAttribute("aria-pressed");

    if (isPressed === "false") {
      await button.click();
    }
  }

  async clickByDataTestId(dataTestId: string) {
    const element = this.page.getByTestId(dataTestId);
    await element.click();
  }

  /**
   * Clicks on a button element by its text content, waiting for it to be visible first.
   *
   * @param buttonText - The text content of the button to click on.
   * @param options - Optional configuration for exact match, timeout, and force click.
   */
  async clickButtonByText(
    buttonText: string | RegExp,
    options: {
      exact?: boolean;
      timeout?: number;
      force?: boolean;
    } = {
      exact: true,
      timeout: 10000,
      force: false,
    },
  ) {
    const buttonElement = this.page
      .getByRole("button")
      .getByText(buttonText, { exact: options.exact });

    await buttonElement.waitFor({
      state: "visible",
      timeout: options.timeout,
    });

    await buttonElement.click({ force: options.force });
  }

  async clickButtonByLabel(label: string | RegExp) {
    await this.page.getByRole("button", { name: label }).first().click();
  }

  async clickLink(options: string | { href: string } | { ariaLabel: string }) {
    let linkLocator: Locator;

    if (typeof options === "string") {
      // Menuitem (e.g. profile) or link.
      linkLocator = this.page
        .getByRole("menuitem", { name: options })
        .or(this.page.getByRole("link", { name: options }))
        .first();
    } else if ("href" in options) {
      linkLocator = this.page.locator(`a[href="${options.href}"]`).first();
    } else {
      linkLocator = this.page
        .getByLabel(options.ariaLabel)
        .getByRole("link")
        .first();
    }

    await linkLocator.click();
  }

  async openProfileDropdown() {
    const header = this.page.locator("nav#global-header");
    await expect(header).toBeVisible();
    await header.getByTestId("KeyboardArrowDownOutlinedIcon").click();
  }

  async goToPageUrl(url: string, heading?: string) {
    await this.page.goto(url);
    await expect(this.page).toHaveURL(url);
    await this.waitForLoad();
    if (heading) {
      await this.verifyHeading(heading);
    }
  }

  async verifyLink(
    arg: string | { label: string },
    options: {
      exact?: boolean;
      notVisible?: boolean;
    } = {
      exact: true,
      notVisible: false,
    },
  ) {
    let linkLocator: Locator;
    let notVisibleCheck: boolean;

    if (typeof arg != "object") {
      linkLocator = this.page
        .getByRole("link", { name: arg, exact: options.exact })
        .first();

      notVisibleCheck = options?.notVisible ?? false;
    } else {
      linkLocator = this.page.getByLabel(arg.label).getByRole("link");
      notVisibleCheck = false;
    }

    if (notVisibleCheck) {
      await expect(linkLocator).toBeHidden();
    } else {
      await expect(linkLocator).toBeVisible();
    }
  }

  private async isLocatorVisible(
    locator: Locator,
    timeout = 10000,
    force = false,
  ): Promise<boolean> {
    try {
      await locator.first().waitFor({
        state: "visible",
        timeout,
      });
      return locator.first().isVisible();
    } catch (error) {
      if (force) throw error;
      return false;
    }
  }

  async isBtnVisibleByTitle(text: string): Promise<boolean> {
    return await this.isLocatorVisible(
      this.page.getByRole("button").and(this.page.locator(`[title="${text}"]`)),
    );
  }

  async isBtnVisible(text: string): Promise<boolean> {
    // Accessible name, or nested text (e.g. profile button named "Settings").
    return await this.isLocatorVisible(
      this.page
        .getByRole("button", { name: text })
        .or(this.page.getByRole("button").filter({ hasText: text })),
    );
  }

  async isTextVisible(text: string, timeout = 10000): Promise<boolean> {
    return await this.isLocatorVisible(this.page.getByText(text), timeout);
  }

  async verifyTextVisible(
    text: string,
    exact = false,
    timeout = 10000,
  ): Promise<void> {
    const locator = this.page.getByText(text, { exact });
    await expect(locator).toBeVisible({ timeout });
  }

  async verifyLinkVisible(text: string, timeout = 10000): Promise<void> {
    const locator = this.page.getByRole("link", { name: text });
    await expect(locator).toBeVisible({ timeout });
  }

  async openSidebar(navBarText: SidebarTabs) {
    const navLink = this.page
      .getByRole("navigation")
      .getByRole("link", { name: navBarText })
      .first();
    await navLink.click({ timeout: 15_000 });
  }

  async openCatalogSidebar(kind: string) {
    await this.openSidebar("Catalog");
    await this.selectMuiBox("Kind", kind);
    await expect(async () => {
      await this.clickByDataTestId("user-picker-all");
      await this.verifyHeading(new RegExp(`all ${kind}`, "i"));
    }).toPass({
      intervals: [3_000],
      timeout: 20_000,
    });
  }

  async openSidebarButton(navBarButtonLabel: string) {
    const navLink = this.page
      .getByRole("navigation")
      .getByRole("button", { name: navBarButtonLabel });
    await navLink.click();
  }

  async selectMuiBox(label: string, value: string) {
    await this.page.getByLabel(label).click();
    await this.page.getByRole("option", { name: value }).click();
  }

  async verifyRowsInTable(
    rowTexts: (string | RegExp)[],
    exact: boolean = true,
  ) {
    for (const rowText of rowTexts) {
      await this.verifyTextInLocator(
        this.page.getByRole("cell"),
        rowText,
        exact,
      );
    }
  }

  async waitForTextDisappear(text: string) {
    await this.page.getByText(text).waitFor({ state: "detached" });
  }

  async verifyText(text: string | RegExp, exact: boolean = true) {
    await this.verifyTextInLocator(null, text, exact);
  }

  private async verifyTextInLocator(
    scope: Locator | null,
    text: string | RegExp,
    exact: boolean,
  ) {
    const elementLocator = scope
      ? scope.getByText(text, { exact }).first()
      : this.page.getByText(text, { exact }).first();

    await elementLocator.waitFor({ state: "visible" });
    await elementLocator.waitFor({ state: "attached" });

    try {
      await elementLocator.scrollIntoViewIfNeeded();
    } catch (error) {
      console.warn(
        `Warning: Could not scroll element into view. Error: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    await expect(elementLocator).toBeVisible();
  }

  async verifyTextInSelector(selector: string, expectedText: string) {
    const elementLocator = this.page
      .locator(selector)
      .getByText(expectedText, { exact: true });

    try {
      await elementLocator.waitFor({ state: "visible" });
      const actualText = (await elementLocator.textContent()) || "No content";

      if (actualText.trim() !== expectedText.trim()) {
        console.error(
          `Verification failed for text: Expected "${expectedText}", but got "${actualText}"`,
        );
        throw new Error(
          `Expected text "${expectedText}" not found. Actual content: "${actualText}".`,
        );
      }
      console.log(
        `Text "${expectedText}" verified successfully in selector: ${selector}`,
      );
    } catch (error) {
      const allTextContent = await this.page
        .locator(selector)
        .allTextContents();
      console.error(
        `Verification failed for text: Expected "${expectedText}". Selector content: ${allTextContent.join(", ")}`,
      );
      throw error;
    }
  }

  async verifyColumnHeading(
    rowTexts: string[] | RegExp[],
    exact: boolean = true,
  ) {
    for (const rowText of rowTexts) {
      const rowLocator = this.page
        .getByRole("columnheader")
        .getByText(rowText, { exact: exact })
        .first();
      await rowLocator.waitFor({ state: "visible" });
      await rowLocator.scrollIntoViewIfNeeded();
      await expect(rowLocator).toBeVisible();
    }
  }

  async verifyHeading(heading: string | RegExp, timeout: number = 20000) {
    const headingLocator = this.page
      .getByRole("heading")
      .filter({ hasText: heading })
      .first();

    await headingLocator.waitFor({ state: "visible", timeout: timeout });
    await expect(headingLocator).toBeVisible();
  }

  async verifyParagraph(paragraph: string) {
    const headingLocator = this.page
      .locator("p")
      .filter({ hasText: paragraph })
      .first();
    await headingLocator.waitFor({ state: "visible", timeout: 20000 });
    await expect(headingLocator).toBeVisible();
  }

  async waitForTitle(text: string, level: number = 1) {
    await this.page
      .getByRole("heading", {
        name: text,
        level: level as 1 | 2 | 3 | 4 | 5 | 6,
      })
      .waitFor({ state: "visible" });
  }

  async clickTab(tabName: string) {
    const tabLocator = this.page.getByRole("tab", { name: tabName });
    await tabLocator.click();
  }

  async verifyCellsInTable(texts: (string | RegExp)[]) {
    for (const text of texts) {
      const cellLocator = this.page.getByRole("cell").filter({ hasText: text });
      const count = await cellLocator.count();

      if (count === 0) {
        throw new Error(
          `Expected at least one cell with text matching ${text}, but none were found.`,
        );
      }

      // Checks if all matching cells are visible.
      for (let i = 0; i < count; i++) {
        await expect(cellLocator.nth(i)).toBeVisible();
      }
    }
  }

  async verifyButtonURL(
    label: string | RegExp,
    url: string | RegExp,
    options: { locator?: string; exact?: boolean } = {
      locator: "",
      exact: true,
    },
  ) {
    // To verify the button URL if it is in a specific locator
    const baseLocator =
      !options.locator || options.locator === ""
        ? this.page
        : this.page.locator(options.locator);

    const buttonUrl = await baseLocator
      .getByRole("button", { name: label, exact: options.exact })
      .first()
      .getAttribute("href");

    expect(buttonUrl).toContain(url);
  }

  /**
   * Verifies that a table row, identified by unique text, contains specific cell texts.
   * @param {string} uniqueRowText - The unique text present in one of the cells within the row. This is used to identify the specific row.
   * @param {Array<string | RegExp>} cellTexts - An array of cell texts or regular expressions to match against the cells within the identified row.
   * @example
   * // Example usage to verify that a row containing "Developer-hub" has cells with the texts "service" and "active":
   * await verifyRowInTableByUniqueText('Developer-hub', ['service', 'active']);
   */

  async verifyRowInTableByUniqueText(
    uniqueRowText: string,
    cellTexts: string[] | RegExp[],
  ) {
    const row = this.page.locator(UI_HELPER_ELEMENTS.rowByText(uniqueRowText));
    await row.waitFor();
    for (const cellText of cellTexts) {
      await expect(
        row.locator("td").filter({ hasText: cellText }).first(),
      ).toBeVisible();
    }
  }

  /**
   * Clicks on a link within a table row that contains a unique text and matches a link's text.
   * @param {string} uniqueRowText - The unique text present in one of the cells within the row. This is used to identify the specific row.
   * @param {string | RegExp} linkText - The text of the link, can be a string or a regular expression.
   * @param {boolean} [exact=true] - Whether to match the link text exactly. By default, this is set to true.
   */
  async clickOnLinkInTableByUniqueText(
    uniqueRowText: string,
    linkText: string | RegExp,
    exact: boolean = true,
  ) {
    const row = this.page.locator(UI_HELPER_ELEMENTS.rowByText(uniqueRowText));
    await row.waitFor();
    await row
      .getByRole("link")
      .getByText(linkText, { exact: exact })
      .first()
      .click();
  }

  /**
   * Clicks on a button within a table row that contains a unique text and matches a button's label or aria-label.
   * @param {string} uniqueRowText - The unique text present in one of the cells within the row. This is used to identify the specific row.
   * @param {string | RegExp} textOrLabel - The text of the button or the `aria-label` attribute, can be a string or a regular expression.
   */
  async clickOnButtonInTableByUniqueText(
    uniqueRowText: string,
    textOrLabel: string | RegExp,
  ) {
    const row = this.page.locator(UI_HELPER_ELEMENTS.rowByText(uniqueRowText));
    await row.waitFor();
    await row.getByRole("button", { name: textOrLabel }).first().click();
  }

  private cardByHeading(cardHeading: string): Locator {
    return this.page
      .locator("div")
      .filter({
        has: this.page.getByText(cardHeading, { exact: true }),
      })
      .filter({ has: this.page.locator("a, button, p") })
      .first();
  }

  private cardByText(cardText: string): Locator {
    return this.page
      .locator("div")
      .filter({ has: this.page.getByText(cardText) })
      .filter({ has: this.page.getByRole("button") })
      .first();
  }

  async verifyLinkinCard(cardHeading: string, linkText: string, exact = true) {
    const link = this.cardByHeading(cardHeading)
      .getByRole("link")
      .getByText(linkText, { exact: exact })
      .first();
    await link.scrollIntoViewIfNeeded();
    await expect(link).toBeVisible();
  }

  async clickBtnInCard(cardText: string, btnText: string, exact = true) {
    const cardLocator = this.cardByText(cardText);
    await cardLocator.scrollIntoViewIfNeeded();
    await cardLocator
      .getByRole("button", { name: btnText, exact: exact })
      .first()
      .click();
  }

  async verifyTextinCard(
    cardHeading: string,
    text: string | RegExp,
    exact = true,
  ) {
    const locator = this.cardByHeading(cardHeading)
      .getByText(text, { exact: exact })
      .first();
    await locator.scrollIntoViewIfNeeded();
    await expect(locator).toBeVisible();
  }

  async verifyTableHeadingAndRows(texts: string[]) {
    const table = this.page.getByRole("table");
    await expect(table.getByRole("row").first()).toBeVisible();
    for (const column of texts) {
      const columnCount = await table
        .getByRole("columnheader")
        .filter({ hasText: column })
        .count();
      expect(columnCount).toBeGreaterThan(0);
    }

    // Checks if the table has at least one row with data
    // Excludes rows that have cells spanning multiple columns, such as "No data available" messages
    const dataRows = table
      .locator("tbody tr")
      .filter({ hasNot: this.page.locator("td[colspan]") });
    expect(await dataRows.count()).toBeGreaterThan(0);
  }

  async verifyTableIsEmpty() {
    const dataRows = this.page
      .locator("table tbody tr")
      .filter({ hasNot: this.page.locator("td[colspan]") });
    expect(await dataRows.count()).toEqual(0);
  }

  async verifyAlertErrorMessage(message: string | RegExp) {
    const alert = this.page
      .getByRole("alertdialog")
      .filter({ hasText: message })
      .or(this.page.getByRole("alert").filter({ hasText: message }))
      .or(this.page.getByText(message));
    await expect(alert.filter({ visible: true }).first()).toBeVisible({
      timeout: 30_000,
    });
  }

  async verifyTextInTooltip(text: string | RegExp) {
    const tooltip = this.page.getByRole("tooltip").getByText(text);
    await expect(tooltip).toBeVisible();
  }
}
