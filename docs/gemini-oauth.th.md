# ต่อ HandLedger v2.1 กับ Gemini Web ผ่าน OAuth

หน้านี้ใช้เมื่อบัญชีคุณมีหน้าต่าง **Custom MCP** ที่กรอก MCP Server URL,
OAuth Client ID และ OAuth Client Secret ได้. ไม่ต้องสร้าง Google Cloud
OAuth Client เพราะ **HandLedger เป็นผู้ออกคีย์และโทเคน** สำหรับ Gemini.
หน้าเว็บสาธารณะและ Cloud Sync/Restore เดิมไม่เปลี่ยน: ข้อมูล local
จะไม่ถูกส่งไปไหนถ้าคุณไม่ได้กดซิงก์เอง.

## 1. ตั้ง Vercel

1. เปิดโปรเจกต์ **handledger → Settings → Environment Variables**.
2. ให้ `DATABASE_URL` และ `OWNER_SECRET_KEY` ตัวเดิมอยู่ใน **Production**.
   OAuth ต้องใช้ Owner Key ที่มีอย่างน้อย 32 ตัวอักษร หากคีย์เดิมสั้นกว่านี้ให้หมุนเป็นคีย์สุ่มใหม่ก่อน
   (และใช้คีย์ใหม่กับ Cloud Sync/CLI ด้วย). หากยังไม่ได้ต่อ Neon ให้ทำตาม [คู่มือตั้งค่า Owner Cloud](owner-cloud.th.md) ก่อน.
3. เพิ่มสองค่าต่อไปนี้ใน **Production**:
   - `OAUTH_CLIENT_ID`: ชื่อ client ที่คุณตั้งไว้สำหรับ Gemini เช่น
     `handledger-gemini-owner`.
   - `OAUTH_CLIENT_SECRET`: รหัสสุ่มใหม่ ยาวอย่างน้อย 32 ตัวอักษร
     และไม่ใช่ `OWNER_SECRET_KEY`. สร้างบนเครื่องด้วย
     `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`.
4. กด **Redeploy** ที่ Production deployment. ไม่ต้องรัน SQL:
   ฐาน OAuth ใช้ PostgreSQL ตัวเดิมและสร้างตารางเมื่อมีการใช้งานที่ผ่านการตรวจสอบ.

อย่าใส่ค่าจริงลง GitHub, URL, แชท หรือ env ที่ขึ้นต้นด้วย `VITE_`.
ใช้ตัวจัดการรหัสผ่านเก็บคีย์และเลือก Sensitive บน Vercel ถ้ามีตัวเลือก.

## 2. กรอกสามช่องใน Gemini Web

| ช่อง | ค่า |
| --- | --- |
| MCP Server URL | `https://handledger.vercel.app/mcp` |
| OAuth Client ID | ค่าเดียวกับ `OAUTH_CLIENT_ID` |
| OAuth Client Secret | ค่าเดียวกับ `OAUTH_CLIENT_SECRET` |

กด **Next / Connect**. เมื่อเบราว์เซอร์พามา
`https://handledger.vercel.app/oauth/authorize` ให้ตรวจชื่อโดเมนก่อน แล้วค่อย
กรอก **Owner Secret Key** ตัวที่ใช้ซิงก์ และกดอนุญาต. ห้ามกรอก Owner Key ใน
ช่อง OAuth Client Secret ของ Gemini. ถ้าหน้าอนุญาตไม่ได้อยู่บน
`handledger.vercel.app` ให้หยุดก่อน.

หลังอนุญาต ให้กด **กลับไป Gemini / Return to Gemini** ที่หน้า HandLedger หนึ่งครั้งเพื่อเชื่อมต่อให้เสร็จ
จากนั้นเลือก HandLedger จากรายการแอป/พิมพ์ @ ถ้าหน้าแชทมีปุ่มเลือก
และลองขอสถิติรวม. Gemini อ่านได้เฉพาะแฮนที่คุณซิงก์ขึ้น PostgreSQL แล้ว
ไม่สามารถแก้ข้อมูลผ่าน MCP. เมื่อเรียก raw hand history ข้อมูลนั้นจะถูก
ส่งให้ Gemini เพื่อวิเคราะห์ตามที่สั่ง.

## การยกเลิกหรือแก้ปัญหา

- ถอดการเชื่อมใน Gemini ได้ที่ **Connected Apps**. หากสงสัยว่าคีย์รั่ว
  หมุน `OAUTH_CLIENT_SECRET` และ redeploy; หาก Owner Key รั่วให้หมุน
  `OWNER_SECRET_KEY` ด้วย. เชื่อมใหม่หลังหมุนคีย์.
- ถ้าใช้ CLI เดิมอยู่ ยังส่ง Owner Key ผ่าน Bearer หรือ `x-api-key`
  เหมือน v2.0 ได้. OAuth token ใช้กับ MCP เท่านั้น ใช้กับ Sync/Restore ไม่ได้.
- Discovery อยู่ที่ `/.well-known/oauth-protected-resource` และ
  `/.well-known/oauth-authorization-server`. ถ้าขึ้น redirect ไม่รองรับ
  อย่าลดการตรวจสอบหรืออนุญาตโดเมนอื่นโดยไม่ตรวจ URL จาก Google.
- ดู [OAuth ของ Google Connected Apps](https://developers.google.com/connected-apps/mcp/oauth)
  และ [คู่มือ Gemini Developer Mode](https://developers.google.com/connected-apps/mcp/dev-mode/usage)
  หากไม่พบเมนูหรืออยากทดสอบการเชื่อม.

Authorization Code ใช้ได้ครั้งเดียวและต้องมี PKCE S256. Refresh Token หมุน
ทุกครั้งที่ใช้ ภายในอายุรวม 30 วัน. Access Token มีอายุ 15 นาทีและจำกัดสิทธิ์
`mcp:read` เฉพาะ HandLedger เท่านั้น.
