import { test, expect, assistantMessages, input } from "./fixtures";

test("dialogue edge newlines do not add blank lines above or below text", async ({
  page,
}) => {
  const api = "http://127.0.0.1:4199/__seed/api/v1";
  const character = await (
    await page.request.post(`${api}/characters`, {
      data: { name: "Spacing", expressionStyle: "ROLEPLAY" },
    })
  ).json();
  const conversation = await (
    await page.request.post(`${api}/conversations`, {
      data: { title: "Dialogue spacing", characterId: character.id },
    })
  ).json();
  for (const content of [
    "Hello.",
    "\nHello.\n",
    "[[mortis-expression:v1]]\n[dialogue]\nHello.\n\nSecond paragraph.\n[/dialogue]",
  ]) {
    await page.request.post(
      `${api}/conversations/${conversation.id}/messages`,
      { data: { role: "ASSISTANT", content } },
    );
  }
  await page.goto(`/?conversation=${conversation.id}`);
  const measure = (bubbles: Element[]) =>
    bubbles.map((bubble) => {
      const paragraphs = bubble.querySelectorAll("p");
      const first = paragraphs[0];
      const node = first.querySelector("span")!.firstChild!;
      const offset = node.textContent!.search(/\S/);
      const range = document.createRange();
      range.setStart(node, offset);
      range.setEnd(node, offset + 1);
      return {
        textTop:
          range.getBoundingClientRect().top -
          bubble.getBoundingClientRect().top,
        padding: getComputedStyle(bubble).padding,
        margin: getComputedStyle(first).margin,
        height: first.getBoundingClientRect().height,
        topPadding:
          first.getBoundingClientRect().top -
          bubble.getBoundingClientRect().top,
        bottomPadding:
          bubble.getBoundingClientRect().bottom -
          paragraphs[paragraphs.length - 1].getBoundingClientRect().bottom,
        paragraphs: paragraphs.length,
      };
    });
  const metrics = await assistantMessages(page)
    .locator(".character-bubble")
    .evaluateAll(measure);
  for (const metric of metrics) {
    expect(metric.padding).toBe("12px 16px");
    expect(metric.margin).toBe("0px");
    expect(metric.textTop).toBeCloseTo(metrics[0].textTop, 1);
    expect(metric.height).toBeCloseTo(metrics[0].height, 1);
    expect(metric.topPadding).toBe(12);
    expect(metric.bottomPadding).toBe(12);
  }
  expect(metrics[2].paragraphs).toBe(2);
  await input(page).fill("Continue");
  await input(page).press("Enter");
  await expect(input(page)).toHaveValue("");
  await page.request.post("http://127.0.0.1:4199/__delta", {
    data: {
      text: "[[mortis-expression:v1]]\n[dialogue]\nHello.\n\nSecond paragraph.\n",
    },
  });
  const stream = page.getByRole("article", {
    name: "Assistant is generating",
    exact: true,
  });
  await expect(stream.locator("p")).toHaveCount(2);
  expect(
    (await stream.locator(".character-bubble").evaluateAll(measure))[0],
  ).toEqual(metrics[2]);
  await page.request.post("http://127.0.0.1:4199/__delta", {
    data: { text: "[/dialogue]" },
  });
  await page.request.post("http://127.0.0.1:4199/__advance");
  await expect(stream).toHaveCount(0);
  expect(
    (
      await assistantMessages(page)
        .last()
        .locator(".character-bubble")
        .evaluateAll(measure)
    )[0],
  ).toEqual(metrics[2]);
});
