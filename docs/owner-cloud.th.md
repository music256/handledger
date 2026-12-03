# HandLedger v2.0: ตั้งค่า Owner Cloud บน Vercel

คนทั่วไปยังเปิด HandLedger ได้ฟรีทันที ไม่ต้องล็อกอิน และแฮนอยู่ใน IndexedDB
ของเบราว์เซอร์เหมือนเดิม ไม่มีซิงก์เบื้องหลัง โหมดเจ้าของส่งข้อมูลก็ต่อเมื่อ
เจ้าของใส่คีย์และกด Sync หรือ Restore เอง

## 1. สร้างฐาน Neon Postgres

1. เปิด Vercel Dashboard เลือกทีมของโปรเจกต์ **handledger**.
2. เข้า **Storage** หรือ **Marketplace → Neon** แล้วเลือก **Create Database**.
   เลือกภูมิภาคใกล้กับ Vercel Functions และตรวจแพ็กเกจ/ราคาก่อนยืนยัน.
3. เชื่อมฐานที่สร้างกับโปรเจกต์ **handledger** และเลือกสภาพแวดล้อม **Production**.
   ถ้า Neon เพิ่ม `DATABASE_URL` ให้อยู่แล้ว ใช้ตัวนั้นได้เลย ถ้าไม่ได้เพิ่ม
   ให้เปิดหน้า **Connection Details** ของ Neon คัดลอก **pooled connection string**
   ของฐานและ role ที่สร้างตารางได้ แล้วเพิ่มเป็น `DATABASE_URL` ในขั้นถัดไป.
   ไม่ต้องใส่ URL ของ Console หรือเอา URL ไปวางในโค้ด.

อ้างอิง [Postgres บน Vercel](https://vercel.com/docs/postgres).

## 2. ตั้ง Environment Variables

ไปที่โปรเจกต์ **handledger → Settings → Environment Variables**. ตั้งให้
**Production** เท่านั้น และเลือก Sensitive ถ้าหน้านั้นมีตัวเลือก:

| ชื่อ | ค่า |
| --- | --- |
| `DATABASE_URL` | Neon Postgres pooled connection string ที่รองรับ TLS |
| `OWNER_SECRET_KEY` | คีย์สุ่มยาวเฉพาะเว็บนี้ แนะนำสุ่ม 32 ไบต์แล้วแปลงเป็น hex |

บน Windows สร้างคีย์ใน PowerShell ได้ด้วย:
```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

เก็บคีย์ในตัวจัดการรหัสผ่าน อย่าส่งในแชท ใส่ใน URL หรือ commit ลง repo.
ห้ามตั้งชื่อตัวแปรขึ้นต้นด้วย `VITE_` เพราะจะกลายเป็นค่าฝั่งเว็บ.
หลังบันทึก ให้ไป **Deployments → เมนู ⋯ ของ Production deployment → Redeploy**.
แค่บันทึกค่าไม่เปลี่ยน deployment ที่ทำงานอยู่.

## 3. ซิงก์และกู้คืน

- เปิด [HandLedger](https://handledger.vercel.app) บนเครื่องที่มีแฮน เลือก
  **Cloud Sync** → ใส่คีย์ → **Sync to Cloud**.
- ข้อมูลที่ส่งรวม raw hand history ซึ่งอาจมีชื่อผู้เล่น ส่งครั้งละไม่เกิน
  500 แฮนและลดขนาดชุดเมื่อไฟล์ยาว. ส่งซ้ำไม่เพิ่มแถวซ้ำ: คีย์เป็น
  `GG:<id>` หรือ `ACR:<id>` เพื่อไม่ชนกันข้ามเว็บ. หลังส่งเสร็จระบบทำ
  snapshot จากแฮนทั้งหมดที่มีบนคลาวด์ ไม่ใช่แค่ชุดที่เพิ่งกดส่ง.
- บนเครื่องใหม่ เปิดโดเมนเดียวกัน ใส่คีย์ แล้วกด **Restore from Cloud**.
  การกู้คืนรวมเข้ากับแฮนบนเครื่อง ไม่ล้างข้อมูลเดิม. Cloud Sync ไม่ใช่
  การลบแบบสองทาง: Clear saved data ล้างเฉพาะเบราว์เซอร์.
- ตารางสร้างเองเมื่อมีคำขอที่ตรวจคีย์ผ่านและต้องใช้ฐานข้อมูลครั้งแรก.
  ลองซิงก์ชุดเล็กก่อนแล้วกู้คืนในอีกโปรไฟล์เบราว์เซอร์.
- ถ้าคีย์รั่ว ให้เปลี่ยน `OWNER_SECRET_KEY` ใน Vercel แล้ว Redeploy.
  คีย์ชุดเดียวใช้ซิงก์ กู้ และอ่านผ่าน MCP จึงให้เฉพาะไคลเอนต์ที่ไว้ใจ.
  คีย์ที่บันทึกไว้ในเบราว์เซอร์อยู่ใน localStorage ของโดเมนนี้ ลืมคีย์เมื่อใช้เครื่องร่วมกัน.

## 4. ต่อ Remote MCP

Endpoint: `https://handledger.vercel.app/mcp` (เหมือนกับ `/api/mcp`).
Transport: **Streamable HTTP**. ใส่ `Authorization: Bearer <คีย์>` หรือ
`x-api-key: <คีย์>` ในไคลเอนต์ที่ตั้ง HTTP header ได้ ไม่ส่งผ่าน query string.

**Gemini CLI:** เพิ่มในไฟล์ settings ส่วนตัว (ไม่ใช่ใน repo). ใช้ค่าจาก
ตัวแปรสภาพแวดล้อมหากไคลเอนต์เวอร์ชันนั้นขยายค่าใน headers; ถ้าไม่ขยาย ให้ตั้ง
header ผ่านการตั้งค่าส่วนตัวที่ไม่ถูกแชร์หรือบันทึกลง GitHub:

```json
{
  "mcpServers": {
    "handledger": {
      "httpUrl": "https://handledger.vercel.app/mcp",
      "headers": { "Authorization": "Bearer $HANDLEDGER_OWNER_KEY" }
    }
  }
}
```

ใช้ `gemini mcp list` เพื่อตรวจสถานะ. ดู
[Gemini CLI: MCP servers](https://geminicli.com/docs/tools/mcp-server/).
ส่วน [Custom Apps ใน Gemini เว็บ/มือถือ](https://support.google.com/gemini/answer/17209137)
เป็นคนละฟีเจอร์: Google จำกัดประเทศและบัญชี และขั้นตอนเชื่อมอาจต้องใช้ OAuth.
ตั้งแต่ v2.1 เซิร์ฟเวอร์รองรับ OAuth สำหรับ Gemini Web เมื่อบัญชีของคุณมีเมนู
Custom MCP. ใช้ [คู่มือต่อ Gemini Web](gemini-oauth.th.md). ถ้าเมนูยังไม่มี ให้ใช้ CLI
หรือ MCP client ที่ส่ง header ได้.

MCP มี 4 เครื่องมือแบบอ่านอย่างเดียว: `get_overall_stats`,
`search_hands`, `get_hand_detail`, `get_biggest_leaks`. วันที่แบบ
`YYYY-MM-DD` ใช้ UTC; วันสุดท้ายรวมทั้งวัน. Rate ใช้จังหวะที่มีโอกาส
(n) ตามเดียวกับ HandLedger. EV เป็น `null` เพราะ HandLedger ไม่มี all-in EV:
EV Cashout ที่ปรากฏในไฟล์เป็นผลเงินจริง ไม่ใช่ EV. ก่อนให้ AI เรียก raw hand
history โปรดจำว่าข้อมูลที่เรียกออกไปจะถูกส่งให้บริการ AI ที่เชื่อมต่ออยู่.
