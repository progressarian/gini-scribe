const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const pageOf = (scope) => (typeof scope.page === "function" ? scope.page() : scope);

export const fieldName = (label) =>
  label instanceof RegExp ? label : new RegExp(`^${escape(label)}(\\s|$)`);

const openList = (control) => control.page().locator("[data-popover-layer]").last();

export async function chooseOption(control, option) {
  await control.click();
  await openList(control)
    .getByRole("option", { name: option, exact: typeof option === "string" })
    .click();
}

export async function optionTexts(control) {
  await control.click();
  const options = openList(control).getByRole("option");
  await options.first().waitFor();
  const texts = await options.allTextContents();
  await control.click();
  return texts;
}

export async function pickOption(scope, label, option) {
  await chooseOption(scope.getByRole("button", { name: fieldName(label) }), option);
}

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

export async function pickDate(scope, label, iso) {
  const page = pageOf(scope);
  await scope.getByRole("textbox", { name: fieldName(label) }).click();
  const layer = page.locator("[data-popover-layer]").last();
  const [year, month] = iso.split("-").map(Number);
  for (let step = 0; step < 80; step += 1) {
    const heading = await layer
      .getByText(new RegExp(`^(${MONTHS.join("|")}) \\d{4}$`))
      .textContent();
    const [name, shownYear] = heading.trim().split(" ");
    const diff = (year - Number(shownYear)) * 12 + (month - 1 - MONTHS.indexOf(name));
    if (diff === 0) break;
    const button =
      diff >= 12
        ? "Next year"
        : diff <= -12
          ? "Previous year"
          : diff > 0
            ? "Next month"
            : "Previous month";
    await layer.getByRole("button", { name: button, exact: true }).click();
  }
  await layer.getByRole("button", { name: String(Number(iso.slice(8, 10))), exact: true }).click();
}

export const choiceOf = (scope, label) => scope.getByRole("button", { name: fieldName(label) });

export const dateOf = (scope, label) => scope.getByRole("textbox", { name: fieldName(label) });

export const shownDate = (iso) => {
  const [year, month, day] = iso.split("-").map(Number);
  return new Date(year, month - 1, day).toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
};
