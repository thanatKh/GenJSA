import { expect, test, type Page } from "@playwright/test";
import { field, fillInput, forward, mockApi } from "./helpers";

async function prepare(page: Page, kind: "jsa" | "wp") {
  const panel = page.getByRole("region", { name: "1. เตรียมคำสั่ง", exact: true });
  await expect(panel).toHaveCSS("row-gap", "12px");
  await page.getByLabel("คอมเมนต์ที่ได้รับ").fill("ช่วยปรับข้อความตามรายละเอียดที่ตกลงกัน");
  await page.getByRole("button", { name: "คัดลอกคำสั่ง", exact: true }).click();
  const status = panel.getByRole("status");
  await expect(status).not.toBeEmpty();
  const preview = panel.getByRole("button", { name: "ดูคำสั่งที่จะคัดลอก", exact: true });
  if (await preview.getAttribute("aria-expanded") !== "true") await preview.click();
  const prompt = await page.getByLabel("คำสั่งแก้ตามคอมเมนต์").inputValue();
  expect(prompt).toContain(`ส่งคำตอบเป็นไฟล์ให้ดาวน์โหลด ชื่อ genjsa-${kind}-revision.json`);
  expect(prompt).toContain("หากสร้างไฟล์ไม่ได้ ให้ตอบ JSON ทั้งชุดในกล่องโค้ดเดียวแทน");
  const receive = page.getByRole("form", { name: "2. นำคำตอบกลับมา" });
  const [pickerBox, textBox] = await Promise.all([
    receive.getByRole("button", { name: "เลือกไฟล์คำตอบ", exact: true }).boundingBox(),
    receive.getByLabel("วางคำตอบจาก AI").boundingBox(),
  ]);
  expect(pickerBox!.height).toBeGreaterThanOrEqual(112);
  expect(pickerBox!.width).toBeCloseTo(textBox!.width);
  expect(textBox!.y - (pickerBox!.y + pickerBox!.height)).toBeGreaterThanOrEqual(12);
  return JSON.parse(prompt.split("\n\n").find((part) => part.startsWith('{"request_id":'))!);
}

test("JSA review uses manual edits, checks latest text and saves approved changes as a separate job", async ({ page, isMobile }) => {
  if (isMobile) await page.setViewportSize({ width: 320, height: 720 });
  const calls = await mockApi(page);
  await fillInput(page);
  await page.getByRole("button", { name: "สร้างเอกสาร" }).click();
  const details = field(page, "details-0");
  await details.fill("รายละเอียดที่แก้มือก่อนเตรียมคำสั่ง");
  await page.getByRole("button", { name: "แก้ตามคอมเมนต์" }).click();
  const request = await prepare(page, "jsa");
  if (isMobile) expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  expect(request.fields).toContainEqual(expect.objectContaining({ id: "1.details", value: "รายละเอียดที่แก้มือก่อนเตรียมคำสั่ง" }));
  expect(request.context).not.toHaveProperty("supervisor");
  await page.getByRole("button", { name: "กลับไปตรวจทาน JSA" }).click();
  await details.fill("แก้มือเพิ่มระหว่างรอคำตอบ");
  await page.locator("#work_activity").fill("งานก่อนแก้ตามคอมเมนต์");
  await expect(page.locator(".editor-action-bar").getByRole("status")).toContainText("บันทึกในเบราว์เซอร์นี้แล้ว");
  await page.getByRole("button", { name: "แก้ตามคอมเมนต์" }).click();

  await page.getByLabel("วางคำตอบจาก AI", { exact: true }).fill(JSON.stringify({
    request_id: request.request_id,
    changes: [
      { id: "1.details", comment: "ปรับรายละเอียด", after: "รายละเอียดจากโมเดล" },
      { id: "work_activity", comment: "ปรับชื่อ", after: "ชื่อที่ไม่รับ" },
    ],
    unresolved: ["ต้องขอข้อมูลผู้รับผิดชอบเพิ่ม"],
  }));
  await page.getByRole("button", { name: "ตรวจข้อเสนอ" }).click();
  const proposal = page.getByRole("group", { name: "ขั้นตอน 1 · รายละเอียด", exact: true });
  await expect(proposal.getByText("แก้มือเพิ่มระหว่างรอคำตอบ", { exact: true })).toBeVisible();
  await expect(proposal.getByText(/ช่องนี้เปลี่ยน/)).toBeVisible();
  await expect(page.getByText("ต้องขอข้อมูลผู้รับผิดชอบเพิ่ม", { exact: true })).toBeVisible();
  await proposal.getByLabel("ข้อความที่เสนอ").fill("ข้อความที่ตรวจแล้ว");
  await proposal.getByRole("checkbox", { name: "รับข้อเสนอนี้" }).check();
  await page.getByRole("button", { name: "บันทึกเป็นฉบับแก้ไข" }).click();
  await expect(details).toHaveValue("ข้อความที่ตรวจแล้ว");
  await expect(page.locator("#work_activity")).toHaveValue("งานก่อนแก้ตามคอมเมนต์");
  expect(calls).toEqual({ jsa: 1, procedure: 0 });
  const jobs = await page.evaluate(() => JSON.parse(localStorage.getItem("genjsa.history.v1")!).entries);
  expect(jobs).toHaveLength(2);
  expect(jobs.map((job: { doc: { steps: { details: string }[] } }) => job.doc.steps[0].details))
    .toEqual(expect.arrayContaining(["แก้มือเพิ่มระหว่างรอคำตอบ", "ข้อความที่ตรวจแล้ว"]));
});

test("WP comment revision restricts structure and keeps the photo with its sub-step", async ({ page, isMobile }) => {
  const calls = await mockApi(page);
  await fillInput(page, "JSA + Procedure");
  await page.getByRole("button", { name: "สร้างเอกสาร" }).click();
  await forward(page, "ถัดไป").click();
  await page.getByRole("alertdialog").getByRole("button", { name: /AI ในระบบ/ }).click();
  const action = page.getByRole("textbox", { name: "ขั้นตอนย่อยที่ 1.1", exact: true });
  await action.fill("ข้อความ WP ที่แก้มือแล้ว");
  const image = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 16;
    canvas.height = 16;
    canvas.getContext("2d")!.fillRect(0, 0, 16, 16);
    return canvas.toDataURL("image/png").split(",")[1];
  });
  await page.locator("#procedure-step-1 li").first().locator('input[type="file"]').setInputFiles({
    name: "wp.png", mimeType: "image/png", buffer: Buffer.from(image, "base64"),
  });
  const photo = page.getByRole("img", { name: "รูปภาพประกอบขั้นตอนย่อยที่ 1.1", exact: true });
  await expect(photo).toBeVisible();
  const sourcePhoto = await photo.getAttribute("src");
  await page.getByRole("button", { name: "แก้ตามคอมเมนต์" }).click();
  const request = await prepare(page, "wp");
  expect(request.fields).toContainEqual(expect.objectContaining({ id: "1.1.action", value: "ข้อความ WP ที่แก้มือแล้ว" }));
  const input = page.getByLabel("วางคำตอบจาก AI", { exact: true });
  await input.fill(JSON.stringify({ request_id: "different-request", changes: [], unresolved: [] }));
  await page.getByRole("button", { name: "ตรวจข้อเสนอ" }).click();
  await expect(page.getByText(/คำตอบมาจากคำสั่งอีกฉบับ/)).toBeVisible();
  const reply = { request_id: request.request_id, changes: [{ id: "1.procedure", comment: "เปลี่ยนหัวข้อ", after: "หัวข้อใหม่" }], unresolved: [] };
  await input.fill(JSON.stringify(reply));
  await page.getByRole("button", { name: "ตรวจข้อเสนอ" }).click();
  await expect(page.getByText(/คำตอบมีช่องที่แก้ไม่ได้/)).toBeVisible();
  const validReply = { ...reply, changes: [{ id: "1.1.action", comment: "แก้รายละเอียด", after: "ข้อความ WP ที่ตรวจแล้ว" }] };
  const fileName = "genjsa-wp-revision.json";
  const picker = page.getByRole("button", { name: "เลือกไฟล์คำตอบ", exact: true });
  if (isMobile) {
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), picker.tap()]);
    await chooser.setFiles({ name: fileName, mimeType: "application/json", buffer: Buffer.from(JSON.stringify(validReply)) });
  } else {
    const dataTransfer = await page.evaluateHandle(({ fileName, text }) => {
      const data = new DataTransfer();
      data.items.add(new File([text], fileName, { type: "application/json" }));
      return data;
    }, { fileName, text: JSON.stringify(validReply) });
    await picker.dispatchEvent("dragover", { dataTransfer });
    await picker.dispatchEvent("drop", { dataTransfer });
  }
  await page.getByRole("checkbox", { name: "รับข้อเสนอนี้" }).check();
  await page.getByRole("button", { name: "บันทึกเป็นฉบับแก้ไข" }).click();
  await expect(action).toHaveValue("ข้อความ WP ที่ตรวจแล้ว");
  await expect(photo).toHaveAttribute("src", sourcePhoto!);
  expect(calls).toEqual({ jsa: 1, procedure: 1 });
});
