// The walk script of the demo: what `video-review record` runs. Each chapter shows one thing the reviewer should judge.
export default async ({ page, url, chapter, click, type, pause }) => {
  await page.goto(url);
  chapter("C1", "Add a task", { desc: "A new task goes to the end of the list and the count goes up.", facts: [{ label: "Look for", text: "\"2 tasks left\" under the list" }] });
  await pause(1200);
  await type(page.getByLabel("New task"), "Book the flights");
  await click(page.getByRole("button", { name: "Add" }));
  await pause(1500);

  chapter("C2", "Finish a task", { desc: "A finished task is struck through and no longer counted." });
  await click(page.getByLabel("Send the invoice"));
  await pause(2000);
};
