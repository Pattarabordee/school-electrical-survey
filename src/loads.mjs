// Load schedule rows and panel records: shape, validation, arithmetic and
// merge. Pure and dependency-light so Node tests and the browser use the same
// rules.
//
// It multiplies and divides the values the surveyor typed, and reports what is
// missing instead of assuming a value. Standard figures enter only where a row's
// kind asks for them (180/360 VA receptacles, table 3-2, and table 3-3 air conditioners, cooking appliances and water heaters on feeders).

import { connectedLoad } from './load-draft.mjs';
import { STATUSES, cleanId, newId } from './record.mjs';

export const ORIGINS = ['ยังไม่ทราบ', 'ของเดิม (พบจริง)', 'ข้อเสนอปรับปรุง'];
export const PROPOSED = ORIGINS[2];
// '' means the phase has not been identified yet.
export const PHASES = ['', 'L1', 'L2', 'L3', '3P'];
export const PENDING = 'รอตรวจสอบ';
// How the comparisons treat a row. '' = load as installed (ข้อ 3.1.6.2).
export const KINDS = ['', 'เต้ารับใช้งานทั่วไป 1–3 เต้า (180 VA ต่อจุด)', 'เต้ารับใช้งานทั่วไป 4 เต้าขึ้นไป (360 VA ต่อจุด)', 'มอเตอร์ตัวเดียวในวงจร',
  'เครื่องปรับอากาศแยกห้อง อาคารประเภทอื่น (สายป้อน 75%)', 'เครื่องหุงต้มอาหาร ไม่ใช่ที่อยู่อาศัย (ตารางที่ 3-3)', 'เครื่องทำน้ำร้อน ไม่ใช่ที่อยู่อาศัย (ตารางที่ 3-3)',
  'เครื่องหุงต้มอาหาร ที่อยู่อาศัย (ตารางที่ 3-3)', 'เครื่องทำน้ำร้อน ที่อยู่อาศัย (ตารางที่ 3-3)'];
const OUTLET_VA = { [KINDS[1]]: 180, [KINDS[2]]: 360 };
const MOTOR = KINDS[3];
const AIRCON = KINDS[4];
// ตารางที่ 3-3 items 2 and 3 (หน้า PDF 77): percent by rank, largest first; the last figure serves every later unit.
const RANKED = { [KINDS[5]]: ['cookers', [1, 0.8, 0.6]], [KINDS[6]]: ['heaters', [1, 1, 0.25]], [KINDS[8]]: ['homeHeaters', [1, 1, 0.25]] };
// ตารางที่ 3-3 item 1 (dwellings): cooking appliances count as 10 A plus 30% of what exceeds 10 A.
const HOME_COOKER = KINDS[7];

export const LOAD_FIELDS = [
  ['panel', 'ตู้/แผง', 120],
  ['circuit', 'วงจร', 40],
  ['description', 'โหลด', 200],
  ['quantity', 'จำนวน', 12],
  ['watts', 'กำลังต่อเครื่อง (W)', 20],
  ['measuredAmps', 'กระแสที่วัดได้ (A)', 20],
  ['phase', 'เฟส', 4],
  ['voltage', 'แรงดันที่ใช้คำนวณ (V)', 20],
  ['powerFactor', 'ตัวประกอบกำลัง', 10],
  ['demandFactor', 'ตัวประกอบความต้องการ', 10],
  ['breaker', 'พิกัดเบรกเกอร์ที่พบ', 60],
  ['cable', 'สายที่พบ', 120],
  ['breakerAmps', 'พิกัดเบรกเกอร์ (A)', 20],
  ['cableSize', 'ขนาดสาย (ตร.มม.)', 20],
  ['cableAmps', 'ขนาดกระแสของสาย (A)', 20],
  ['length', 'ความยาวสายเที่ยวเดียว (ม.)', 20],
  ['vdPerAm', 'แรงดันตกจากตาราง (mV/A/m)', 20],
  ['kind', 'ชนิดโหลดที่ใช้เทียบ', 60],
  ['origin', 'ประเภทรายการ', 40],
  ['source', 'แหล่งที่มาของค่า', 200],
  ['status', 'สถานะข้อมูล', 40],
  ['note', 'หมายเหตุ', 1000],
];
const LABELS = Object.fromEntries(LOAD_FIELDS.map(([key, label]) => [key, label]));

// Values that may each carry their own source, when it differs from the row's.
// Numbers used only by checkLines. Each must be above 0 when filled.
export const CHECK_FIELDS = ['breakerAmps', 'cableSize', 'cableAmps', 'length', 'vdPerAm'];
export const SOURCED = ['quantity', 'watts', 'voltage', 'powerFactor', 'demandFactor', 'breaker', 'cable', ...CHECK_FIELDS];
// 250 since table sources can carry three factors (temperature, table 5-8, table 5-45 or 5-46)
export const MAX_SOURCE = 250;
// An edit past this is refused, never trimmed: history is not dropped silently.
export const MAX_HISTORY = 1000;

export const PANEL_FIELDS = [
  ['name', 'ตู้/แผง', 120],
  ['fedFrom', 'รับไฟจาก', 120],
  ['mainBreaker', 'เบรกเกอร์เมนที่พบ', 60],
  ['feederCable', 'สายป้อนที่พบ', 120],
  ['measuredAmps', 'กระแสที่วัดได้ที่เมน (A)', 20],
  ['mainAmps', 'พิกัดเบรกเกอร์เมน (A)', 20],
  ['feederSize', 'ขนาดสายป้อน (ตร.มม.)', 20],
  ['feederAmps', 'ขนาดกระแสของสายป้อน (A)', 20],
  ['feederLength', 'ความยาวสายป้อนเที่ยวเดียว (ม.)', 20],
  ['feederVd', 'แรงดันตกของสายป้อนจากตาราง (mV/A/m)', 20],
  ['feederVoltage', 'แรงดันของสายป้อนที่ใช้คิดร้อยละ (V)', 20],
  ['source', 'แหล่งที่มาของข้อมูลตู้', 200],
  ['status', 'สถานะข้อมูล', 40],
  ['note', 'หมายเหตุ', 1000],
];

// Numbers used only by feederLines. Each must be above 0 when filled.
export const PANEL_CHECK_FIELDS = ['mainAmps', 'feederSize', 'feederAmps', 'feederLength', 'feederVd', 'feederVoltage'];
const PANEL_LABELS = Object.fromEntries(PANEL_FIELDS.map(([key, label]) => [key, label]));

export const LOAD_NOTE =
  'ร่างเพื่อให้วิศวกรตรวจ: กำลังติดตั้งและกระแสคำนวณจากค่าที่ผู้สำรวจกรอกเท่านั้น ' +
  'ตัวประกอบความต้องการ (demand factor) ใช้เฉพาะค่าที่ผู้ใช้กรอกเอง และระบบไม่ได้ตรวจค่านั้นกับมาตรฐาน ยกเว้นในกระแสสายป้อน ซึ่งเต้ารับใช้งานทั่วไปที่ไม่ได้กรอกค่านี้จะใช้ตารางที่ 3-2 และแถวที่ผู้ใช้เลือกชนิดเป็นเครื่องปรับอากาศแยกห้องจะใช้ร้อยละ 75 ตามตารางที่ 3-3 ของมาตรฐาน และแถวที่เลือกชนิดเป็นเครื่องหุงต้มอาหารหรือเครื่องทำน้ำร้อน จะคิดตามตารางเดียวกัน (ข้อ 1 สำหรับที่อยู่อาศัย ข้อ 2 และ 3 สำหรับอาคารอื่น ตามชนิดที่ผู้ใช้เลือก) ' +
  // Read from D:\Engineering-KB, EIT text file, PDF page 76, on 2026-12-19.
  '(มาตรฐาน วสท. 022001-22 พ.ศ. 2564 ข้อ 3.2.3.6 ระบุว่าดีมานด์แฟกเตอร์ตามข้อ 3.2.3 ใช้กับการคำนวณสายป้อนเท่านั้น ห้ามใช้กับวงจรย่อย) ' +
  'ไม่ใช่การเลือกขนาดสายหรือเบรกเกอร์ และไม่ใช่การตรวจตามมาตรฐาน ' +
  'กระแส 3 เฟสคิดแบบโหลดสมดุลจากแรงดันระหว่างสายที่กรอก';

// Clauses read from D:\\Engineering-KB (EIT text file, PDF pages 73, 74, 86, 349-354) on 2026-12-20.
export const CHECK_NOTE =
  'ผลเทียบเบื้องต้นเป็นการเทียบตัวเลขที่ผู้ใช้กรอกกับข้อความในมาตรฐาน วสท. 022001-22 พ.ศ. 2564 ' +
  '(ข้อ 3.1.3 และ 3.1.4.2 หน้า PDF 73, ข้อ 3.6 หน้า 86, ภาคผนวก ฐ ซึ่งเป็นข้อแนะนำ หน้า 349–354) ไม่ใช่การรับรองว่าผ่านมาตรฐาน ' +
  'และ "ไม่พบข้อขัดแย้ง" หมายถึงตัวเลขสองค่าที่เทียบกันไม่ขัดกันเท่านั้น: ' +
  'ข้อ 3.1 ไม่ใช้กับวงจรย่อยของมอเตอร์ (ข้อ 3.1.1 ให้ดูบทที่ 6) แถวที่ผู้ใช้เลือกชนิดเป็นมอเตอร์ตัวเดียวจะเทียบเฉพาะขนาดสายตามข้อ 6.3.5 (หน้า PDF 173) โดยใช้กระแสที่คำนวณจากกำลังที่กรอกแทนพิกัดกระแสโหลดเต็มที่ ส่วนเครื่องป้องกันของวงจรมอเตอร์ไม่ได้เทียบ วงจรย่อยที่มีมอเตอร์หลายตัวไม่ได้เทียบ สายป้อนที่จ่ายมอเตอร์เทียบเบื้องต้นกับกระแสสายป้อนบวกร้อยละ 25 ของกระแสต่อเครื่องของมอเตอร์ตัวใหญ่ที่สุด (ข้อ 6.3.7 และ 6.3.8 หน้า PDF 174–175) เฉพาะเมื่อกรอกขนาดกระแสของสายป้อน ค่านี้ไม่ใช้ DF ที่กรอกในแถวมอเตอร์ (ข้อ 6.3.9) และบรรทัดเทียบตามข้อ 3.2.1 กับ 3.2.2 ของสายป้อนที่จ่ายมอเตอร์ไม่ติด [ไม่พบข้อขัดแย้ง] โดยไม่ได้คิดมอเตอร์ใช้งานไม่ต่อเนื่องตามตารางที่ 6-1 และบรรทัดนั้นติด [ควรตรวจ] เสมอ แอปไม่ตัดสินเองว่าโหลดใดเป็นมอเตอร์ ' +
  'แถวที่ผู้ใช้เลือกชนิดเป็นเต้ารับใช้งานทั่วไป (1 เฟส) จะใช้ 180 หรือ 360 VA ต่อจุดตามข้อ 3.1.6.3 (หน้า PDF 74) ในการเทียบและในกระแสสายป้อน เว้นแต่กำลังที่กรอกให้กระแสมากกว่า จะใช้ค่าที่มากกว่า ไม่เปลี่ยนกำลังติดตั้งที่กรอก ในกระแสสายป้อน เต้ารับที่คิดจุดละ 180 VA และไม่ได้กรอก DF เองใช้ดีมานด์แฟกเตอร์ตามตารางที่ 3-2 (ข้อ 3.2.3.3 หน้า PDF 76–77 สำหรับสถานที่ที่ไม่ใช่ที่อยู่อาศัย) คิดจากผลรวมของสายป้อนนั้น ตารางที่ 3-1 (แสงสว่าง หน้า PDF 76) กำหนดร้อยละ 100 ทุกขนาดสำหรับอาคารประเภทอื่น แอปจึงคิดแสงสว่างเต็ม ถ้าอาคารเป็นที่พักอาศัย โรงแรม หรือโรงเก็บพัสดุ ผู้ใช้กรอก DF รายแถวเอง ตารางที่ 3-3 (หน้า PDF 77): แถวที่ผู้ใช้เลือกชนิดเป็นเครื่องปรับอากาศแยกแต่ละห้องในโรงแรมหรืออาคารประเภทอื่น และไม่ได้กรอก DF คิดร้อยละ 75 ในกระแสสายป้อนเท่านั้น การจัดว่าอาคารเป็นประเภทใดเป็นการเลือกของผู้ใช้ แอปไม่ได้ตรวจ ตารางไม่ได้กำหนดจำนวนเครื่องขั้นต่ำ สายป้อนที่จ่ายเครื่องปรับอากาศเพียงไม่กี่เครื่องจึงอาจได้กระแสต่ำกว่าจริง บรรทัดนี้จึงติด [ควรตรวจ] เสมอ แถวชนิดนี้ไม่ถูกนับเป็นมอเตอร์ในคำเตือนของบทที่ 6 แถวที่ผู้ใช้เลือกชนิดเป็นเครื่องหุงต้มอาหารหรือเครื่องทำน้ำร้อนในอาคารที่ไม่ใช่ที่อยู่อาศัย และไม่ได้กรอก DF คิดในกระแสสายป้อนตามข้อ 2 และ 3 ของตารางที่ 3-3 (เครื่องหุงต้มอาหาร: ตัวใหญ่ที่สุดร้อยละ 100 รองลงมาร้อยละ 80 ที่เหลือร้อยละ 60 เครื่องทำน้ำร้อน: สองตัวแรกที่ใหญ่ที่สุดร้อยละ 100 ที่เหลือร้อยละ 25) โดยจัดลำดับตามกระแสต่อเครื่อง (กระแสของแถวหารจำนวน) แยกแต่ละสายเส้น ตารางไม่ได้เขียนวิธีคิดแยกเฟสไว้ และแอปใช้กระแสที่คำนวณจากกำลังที่กรอกแทนกระแสใช้งานจริง บรรทัดนี้จึงติด [ควรตรวจ] เสมอ แถวที่เลือกชนิดเป็นเครื่องหุงต้มอาหารหรือเครื่องทำน้ำร้อนในอาคารที่อยู่อาศัยและไม่ได้กรอก DF คิดตามข้อ 1 ของตาราง (เครื่องหุงต้มอาหาร: 10 แอมแปร์ + ร้อยละ 30 ของส่วนที่เกิน 10 แอมแปร์ คิดจากผลรวมของแต่ละสายเส้น โดยคิด 10 แอมแปร์ครั้งเดียวต่อสายเส้นของสายป้อน รวมตู้ย่อย ซึ่งอาจต่ำไปถ้าสายป้อนจ่ายที่อยู่อาศัยหลายหลัง เครื่องทำน้ำร้อน: ตารางเขียนว่าสองตัวแรกที่ใช้งานเต็มและที่เหลือร้อยละ 25 แอปใช้สองตัวที่กระแสมากที่สุดแทน) เครื่องปรับอากาศในอาคารที่อยู่อาศัยเป็นร้อยละ 100 ตามตาราง จึงไม่ต้องเลือกชนิด เครื่องปรับอากาศแบบส่วนกลาง (ภาคผนวก ฌ. ซึ่งเป็นข้อแนะนำ) แอปไม่ได้ใช้ให้ ' +
  'กระแสที่ใช้เทียบคือผลรวมกระแสของทุกแถวที่มีตู้และเลขวงจรเดียวกัน (แถวของเดิมไม่รวมแถวข้อเสนอปรับปรุง) คิดจากค่าที่กรอก ยังไม่ใช่โหลดสูงสุดตามข้อ 3.1.6 ทั้งหมด ' +
  'ขนาดกระแสของสายคัดลอกจากตารางที่ 5-20 (สายหุ้มฉนวนพีวีซีในท่อร้อยสายในอากาศ หน้า PDF 137) ตารางที่ 5-21 (สายมีเปลือกนอกเดินเกาะผนังในอากาศ หน้า PDF 138) ตารางที่ 5-27 (สายหุ้มฉนวน XLPE ในท่อร้อยสายในอากาศ หน้า PDF 143) หรือตารางที่ 5-23 (สายพีวีซีมีเปลือกนอกร้อยท่อฝังดินหรือฝังดินโดยตรง หน้า PDF 140 ใช้ตัวคูณอุณหภูมิตามตารางที่ 5-44 และคูณตารางที่ 5-45 หรือ 5-46 ของการวางหลายวงจรเรียงกันแนวระดับในดิน (หน้า PDF 165) ให้เฉพาะเมื่อผู้ใช้เลือกจำนวนวงจรและระยะห่างในฟอร์ม) หรือตารางที่ 5-29 (สาย XLPE มีเปลือกนอกร้อยท่อฝังดินหรือฝังดินโดยตรง หน้า PDF 145 เงื่อนไขเดียวกับตารางที่ 5-23) ได้ด้วยปุ่มในฟอร์ม ผลเทียบที่ใช้ค่าของสาย XLPE 90°C (ตารางที่ 5-27, 5-29 และคอลัมน์ XLPE ของ 5-21) ไม่ได้ตรวจพิกัดอุณหภูมิของอุปกรณ์ปลายสาย (ข้อ 5.25.2.2 ง)) พิกัดอุณหภูมิของท่อ (ข้อ 5.8.2.1 ง) และ 5.8.2.2 จ)) และสายต่างชนิดในท่อเดียวกัน (หมายเหตุ 5 ของตารางที่ 5-8) จึงอาจดีกว่าจริง ค่าของตารางต้องปรับตามอุณหภูมิโดยรอบ (ตารางที่ 5-43 หน้า PDF 163 คอลัมน์พีวีซี 70°C หรือ XLPE 90°C ตามคอลัมน์ที่เลือก ส่วนตารางที่ 5-23 และ 5-29 คิดที่ 30°C และใช้ตารางที่ 5-44 หน้า PDF 164) และสำหรับตารางที่ 5-20, 5-27 และคอลัมน์ร้อยท่อฝังดินของ 5-23 และ 5-29 ตามจำนวนกลุ่มวงจรในท่อเดียวกัน (ตารางที่ 5-8 หน้า PDF 132 ตามข้อ 5.25.1.6) และสำหรับตารางที่ 5-21 ตามจำนวนวงจรที่เดินเกาะผนังเรียงกัน (ตารางที่ 5-8 คอลัมน์เดินสายบนผิวหรือเกาะผนัง ตามข้อ 5.14.6 หน้า PDF 123) แอปคูณให้เฉพาะตัวคูณที่ผู้ใช้เลือกในฟอร์ม และปัดลงเป็นทศนิยม 2 ตำแหน่ง อุณหภูมิ จำนวนกลุ่มวงจร จำนวนวงจรที่วางเรียงกันในดินและระยะห่าง เป็นค่าที่ผู้ใช้เลือกเอง แอปไม่ได้ตรวจกับหน้างาน ถ้าเลือกทั้งตารางที่ 5-8 และตารางที่ 5-46 แอปคูณทั้งสองตัว ซึ่งมาตรฐานไม่ได้เขียนกรณีนี้ไว้ตรง ๆ ผลเทียบที่ใช้ค่าที่ที่มาระบุว่า "ก่อนตัวคูณปรับค่า" "ยังไม่ปรับ" หรือ "ไม่ได้คูณ" จึงอาจดีกว่าจริง (ดูที่มารายค่าของแถวและหมายเหตุของตู้) วิธีเดินสายแบบอื่นต้องอ่านจากตารางของมาตรฐานเอง ค่า mV/A/m คัดลอกจากตาราง ฐ.1 ถึง ฐ.4 ได้ด้วยปุ่มในฟอร์ม แต่ผู้ใช้ต้องเลือกตาราง กลุ่มการติดตั้ง และคอลัมน์ 1 เฟสหรือ 3 เฟสเอง ระบบไม่ได้ตรวจว่าเลือกตรงกับของจริง ตารางคิดไว้สำหรับตัวประกอบกำลัง 0.85 ล้าหลังถึง 1 และระบบ 3 เฟสสมดุล (หน้า PDF 350) ' +
  'แรงดันตก = mV/A/m × กระแส × ความยาวเที่ยวเดียว ÷ 1000 เป็นการคิดจากหน่วยของตาราง ภาคผนวกไม่ได้เขียนสูตรนี้ไว้ตรง ๆ ' +
  'ร้อยละคิดเทียบกับแรงดันที่กรอกในแถว ซึ่งอาจไม่ใช่แรงดันระบุของระบบ (230/400 V) ที่ข้อ 3.6 ใช้ ' +
  'การเทียบสายป้อน (ข้อ 3.2.1 และ 3.2.2 หน้า PDF 75) ใช้กระแสของสายเส้นที่มากที่สุด โดยบวกกระแสของแต่ละแถวแบบเลขคณิต ' +
  'รวมตู้ที่บันทึกว่ารับไฟต่อจากตู้นั้น ใช้ DF ที่กรอกรายแถว (ร้อยละ 75 ของเครื่องปรับอากาศแยกห้องและการคิดตามลำดับขนาดของเครื่องหุงต้มอาหารกับเครื่องทำน้ำร้อนตามตารางที่ 3-3 และตารางที่ 3-2 สำหรับเต้ารับตามที่กล่าวข้างต้น ซึ่งลดกระแสของแถวเต้ารับทุกสายในสัดส่วนเดียวกัน ถ้าเต้ารับกระจายไม่เท่ากันในแต่ละสาย กระแสของสายที่มากที่สุดอาจต่ำกว่าจริง) และไม่รวมแถวข้อเสนอปรับปรุง ยังไม่ใช่โหลดสูงสุดตามข้อ 3.2.3 ' +
  'พิกัดเบรกเกอร์เมนของตู้ถูกใช้แทนเครื่องป้องกันกระแสเกินของสายป้อน ถ้าสายป้อนถูกป้องกันด้วยเบรกเกอร์ที่ตู้ต้นทางซึ่งพิกัดต่างกัน ให้กรอกพิกัดของตัวนั้น ' +
  'DF ที่กรอกรายแถวถูกใช้ซ้ำกับสายป้อนทุกระดับ แต่ตาราง 3-1 ถึง 3-3 คิดเป็นขั้นจากโหลดรวม ผลเทียบของสายป้อนชั้นบนจึงอาจต่ำกว่าจริง ' +
  'ตู้ที่ยังไม่ได้บันทึกว่ารับไฟจากไหนไม่ถูกรวมในกระแสสายป้อนของตู้ใด (การเชื่อมใช้ชื่อตู้ที่ตรงกันทุกตัวอักษร) ' +
  'แรงดันของสายป้อนที่กรอกต้องตรงกับคอลัมน์ของตารางที่ใช้ (1 เฟสกับแรงดันเฟส หรือ 3 เฟสกับแรงดันระหว่างสาย) และสายป้อน 3 เฟสที่โหลดไม่สมดุลจะมีแรงดันตกจริงมากกว่าที่คิดได้ ' +
  'แรงดันตกรวมแสดงเฉพาะเมื่อทุกช่วงตามระเบียนตู้มีค่าครบ ไม่แสดงสำหรับแถวข้อเสนอปรับปรุงหรือเมื่อระเบียนตู้ป้อนวนกัน และถ้ามีช่วงต้นทางที่ยังไม่ได้บันทึก ผลรวมจริงจะมากกว่าที่แสดง';
export const WARN = '[ควรตรวจ]';
const FINE = '[ไม่พบข้อขัดแย้ง]';

const DECIMAL = /^(?:\d+(?:\.\d*)?|\.\d+)$/;
const number = text => (DECIMAL.test(String(text ?? '').trim()) ? Number(text) : null);
const text = (value, max) => String(value ?? '').replace(/\u0000/g, '').trim().slice(0, max);
const isObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const unitFraction = value => value > 0 && value <= 1;

// Two decimals, except a small non-zero value keeps two significant digits so
// it is never printed as a real zero.
export const round2 = value => (value !== 0 && Math.abs(value) < 0.01 ? Number(value.toPrecision(2)) : Number(value.toFixed(2)));

function checkFields(input, fields, errors) {
  for (const [key, label, max] of fields) {
    if (String(input[key] ?? '').replace(/\u0000/g, '').trim().length > max) errors.push(`${label}ยาวเกินกำหนด (สูงสุด ${max} ตัวอักษร)`);
  }
}

export function validateLoad(input) {
  if (!isObject(input)) return { ok: false, errors: ['แถวโหลดไม่ใช่ข้อมูลที่ถูกต้อง'] };
  const errors = [];
  checkFields(input, LOAD_FIELDS, errors);
  const filled = key => String(input[key] ?? '').trim() !== '';
  if (!filled('panel')) errors.push('ต้องระบุตู้/แผง');
  if (!filled('description')) errors.push('ต้องระบุโหลด');
  if (filled('quantity') && !/^\d+$/.test(String(input.quantity).trim())) errors.push('จำนวนต้องเป็นจำนวนเต็มที่ไม่ติดลบ หรือเว้นว่างถ้ายังไม่ทราบ');
  if (filled('watts') && number(input.watts) === null) errors.push('กำลังต่อเครื่องต้องเป็นตัวเลขที่ไม่ติดลบ หรือเว้นว่างถ้ายังไม่ทราบ');
  if (filled('voltage') && !(number(input.voltage) > 0)) errors.push('แรงดันต้องเป็นตัวเลขมากกว่า 0 หรือเว้นว่างถ้ายังไม่ทราบ');
  if (filled('powerFactor') && !unitFraction(number(input.powerFactor))) errors.push('ตัวประกอบกำลังต้องมากกว่า 0 และไม่เกิน 1 หรือเว้นว่างถ้ายังไม่ทราบ');
  if (filled('demandFactor') && !unitFraction(number(input.demandFactor))) errors.push('ตัวประกอบความต้องการต้องมากกว่า 0 และไม่เกิน 1 หรือเว้นว่างถ้ายังไม่มีผู้กำหนด');
  if (filled('measuredAmps') && number(input.measuredAmps) === null) errors.push('กระแสที่วัดได้ต้องเป็นตัวเลขที่ไม่ติดลบ หรือเว้นว่างถ้ายังไม่ได้วัด');
  for (const key of CHECK_FIELDS) {
    if (filled(key) && !(number(input[key]) > 0)) errors.push(`${LABELS[key]}ต้องเป็นตัวเลขมากกว่า 0 หรือเว้นว่างถ้ายังไม่ทราบ`);
  }
  if (filled('phase') && !PHASES.includes(input.phase)) errors.push(`เฟส "${input.phase}" ไม่อยู่ในรายการที่ระบบรองรับ`);
  if (filled('kind') && !KINDS.includes(input.kind)) errors.push(`ชนิดโหลดที่ใช้เทียบ "${input.kind}" ไม่อยู่ในรายการที่ระบบรองรับ`);
  if (filled('origin') && !ORIGINS.includes(input.origin)) errors.push(`ประเภทรายการ "${input.origin}" ไม่อยู่ในรายการที่ระบบรองรับ`);
  if (filled('status') && !STATUSES.includes(input.status)) errors.push(`สถานะ "${input.status}" ไม่อยู่ในรายการที่ระบบรองรับ`);
  if (input.excluded !== undefined && typeof input.excluded !== 'boolean') errors.push('ค่า "ไม่นับรวม" ต้องเป็น true หรือ false');
  if (input.sources !== undefined) {
    if (!isObject(input.sources)) errors.push('ที่มารายค่าไม่ใช่ข้อมูลที่ถูกต้อง');
    else {
      for (const [key, value] of Object.entries(input.sources)) {
        if (!SOURCED.includes(key)) errors.push(`ที่มารายค่ามีช่องที่ระบบไม่รู้จัก "${key}"`);
        else if (typeof value !== 'string' || value.trim().length > MAX_SOURCE) errors.push(`ที่มาของ${LABELS[key]}ต้องเป็นข้อความไม่เกิน ${MAX_SOURCE} ตัวอักษร`);
      }
    }
  }
  if (input.statuses !== undefined) {
    if (!isObject(input.statuses)) errors.push('สถานะรายค่าไม่ใช่ข้อมูลที่ถูกต้อง');
    else {
      for (const [key, value] of Object.entries(input.statuses)) {
        if (!SOURCED.includes(key)) errors.push(`สถานะรายค่ามีช่องที่ระบบไม่รู้จัก "${key}"`);
        else if (value !== '' && !STATUSES.includes(value)) errors.push(`สถานะของ${LABELS[key]} "${value}" ไม่อยู่ในรายการที่ระบบรองรับ`);
      }
    }
  }
  if (input.history !== undefined && !(Array.isArray(input.history) && input.history.length <= MAX_HISTORY && input.history.every(isObject))) {
    errors.push('ประวัติการแก้ไขไม่ใช่ข้อมูลที่ถูกต้อง');
  } else {
    // A past version of the row is held to the row's own rules: what would be dropped or cut on save is refused with a reason.
    // A Set and a cap of 20 reasons: a hostile backup with thousands of bad history entries must not freeze the import.
    const past = new Set();
    for (const old of input.history || []) {
      for (const error of validateLoad({ ...old, history: undefined }).errors) past.add(`ประวัติการแก้ไข: ${error}`);
      if (past.size >= 20) break;
    }
    errors.push(...[...past].slice(0, 20));
  }
  return { ok: errors.length === 0, errors };
}

// The recorded values of a row, without identity or history.
function values(input) {
  const row = {};
  for (const [key, , max] of LOAD_FIELDS) row[key] = text(input[key], max);
  row.origin ||= ORIGINS[0];
  row.status ||= STATUSES[0];
  // Excluded rows stay stored and visible but leave every total: the app
  // archives instead of deleting.
  row.excluded = input.excluded === true;
  row.sources = {};
  for (const key of SOURCED) {
    const value = text(isObject(input.sources) ? input.sources[key] : '', MAX_SOURCE);
    if (value) row.sources[key] = value;
  }
  // A value's own status, only where it differs from the row's.
  row.statuses = {};
  for (const key of SOURCED) {
    const value = isObject(input.statuses) ? input.statuses[key] : '';
    if (STATUSES.includes(value)) row.statuses[key] = value;
  }
  return row;
}

// Call only after validateLoad passed: the slice() caps are a backstop, not a
// way to shorten what the surveyor typed.
export function normalizeLoad(input, { now = new Date() } = {}) {
  const stamp = new Date(now).toISOString();
  return {
    id: cleanId(input.id) || newId(),
    ...values(input),
    history: (Array.isArray(input.history) ? input.history : []).slice(-MAX_HISTORY)
      .map(old => ({ ...values(old), updatedAt: text(old.updatedAt, 40) })),
    createdAt: text(input.createdAt, 40) || stamp,
    updatedAt: text(input.updatedAt, 40) || stamp,
  };
}

const FULL = `แก้ไขครบ ${MAX_HISTORY} ครั้งแล้ว จึงไม่บันทึก เพื่อไม่ให้ประวัติรุ่นเก่าหาย กรุณาสำรองข้อมูลแล้วสร้างรายการใหม่`;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// An edit keeps the version it replaces: the stored row is appended to the
// history of the new one, so no recorded value is lost by editing. Returns
// null when nothing changed, so a no-op save writes nothing.
export function reviseLoad(current, edited, { now = new Date() } = {}) {
  const { history = [], id, createdAt, updatedAt, ...previous } = current;
  if (same(values(previous), values(edited))) return null;
  if (history.length >= MAX_HISTORY) throw new Error(FULL);
  return normalizeLoad({ ...edited, id, createdAt, updatedAt: undefined, history: [...history, { ...previous, updatedAt }] }, { now });
}

// watts: quantity x unit watts. amps and demandWatts: only when every input
// they need was recorded; otherwise null, with the list of what is missing.
export function computeLoad(row) {
  const watts = connectedLoad(String(row.quantity ?? ''), String(row.watts ?? ''));
  const voltage = number(row.voltage);
  const pf = number(row.powerFactor);
  const df = number(row.demandFactor);
  const missing = [];
  if (watts === null) missing.push('จำนวนและกำลังต่อเครื่อง');
  if (!row.phase) missing.push('เฟส');
  if (!(voltage > 0)) missing.push('แรงดัน');
  if (!unitFraction(pf)) missing.push('ตัวประกอบกำลัง');
  const amps = missing.length ? null : watts / ((row.phase === '3P' ? Math.sqrt(3) : 1) * voltage * pf);
  const demandWatts = watts !== null && unitFraction(df) ? watts * df : null;
  return { watts, amps, demandWatts, missing };
}

// Current used by the comparisons only. A general-use receptacle counts 180 or
// 360 VA a point (ข้อ 3.1.6.3) whatever watts were typed; the typed load stays as typed.
// The larger typed load wins: it suggests a receptacle for a known appliance (ข้อ 3.1.6.4).
function outletAmps(row) {
  const va = OUTLET_VA[row.kind];
  const [points, voltage] = [number(row.quantity), number(row.voltage)];
  return va && points > 0 && voltage > 0 && row.phase && row.phase !== '3P' ? points * va / voltage : null;
}
// Whatever is compared with a limit is rounded up, so a value just over the limit never reads as equal to it.
const up = value => Math.ceil(value * 100 - 1e-7) / 100 + 0; // + 0 turns -0 into 0
export function checkAmps(row) {
  const [outlet, typed] = [outletAmps(row), computeLoad(row).amps];
  // watts typed but no current yet (blank PF): the appliance may exceed the per-point allowance, so the row stays pending
  if (outlet !== null && typed === null && number(row.watts) > 0) return null;
  return outlet === null ? typed : Math.max(outlet, typed ?? 0);
}

// The worked calculation for one row, as plain sentences. Every export and the
// page show these same lines, so the arithmetic can be checked by hand.
export function calcLines(row) {
  const { watts, amps, demandWatts, missing } = computeLoad(row);
  const lines = [];
  lines.push(watts === null
    ? `กำลังติดตั้ง: ${PENDING} (ยังไม่มีจำนวนหรือกำลังต่อเครื่อง)`
    : `กำลังติดตั้ง P = จำนวน × กำลังต่อเครื่อง = ${row.quantity} × ${row.watts} = ${round2(watts)} W`);
  if (amps === null) {
    lines.push(`กระแส: ${PENDING} (ขาด: ${missing.join(', ')})`);
  } else if (row.phase === '3P') {
    lines.push(`กระแส I = P ÷ (√3 × V × PF) = ${round2(watts)} ÷ (√3 × ${row.voltage} × ${row.powerFactor}) = ${round2(amps)} A`);
  } else {
    lines.push(`กระแส I = P ÷ (V × PF) = ${round2(watts)} ÷ (${row.voltage} × ${row.powerFactor}) = ${round2(amps)} A`);
  }
  if (demandWatts !== null) {
    lines.push(`โหลดตามตัวประกอบความต้องการที่กรอก = P × DF = ${round2(watts)} × ${row.demandFactor} = ${round2(demandWatts)} W (ค่า DF เป็นของผู้กรอก ระบบไม่ได้ตรวจกับมาตรฐาน ใช้ประกอบการคิดสายป้อนเท่านั้น)`);
  }
  return lines;
}

// A clamp-meter reading set beside the breaker rating and the computed current. One reading is a moment,
// not the peak, so it is never called fine: only a reading above the rating is flagged.
function measuredLines(value, rating, ratingName, of, computed = 0) {
  const measured = number(value);
  if (measured === null) return [];
  if (rating > 0 && measured > rating) return [`${WARN} กระแสที่วัดได้ ${measured} A สูงกว่า${ratingName} ${rating} A`];
  return [`กระแสที่วัดได้ ${measured} A${rating > 0 ? ` ขณะวัดเหลือ ${round2(rating - measured)} A ถึง${ratingName} ${rating} A` : ''}` +
    `${computed > 0 ? ` · กระแสที่คำนวณจากตารางโหลด ${computed} A` : ''} (ค่าขณะวัด ไม่ใช่ค่าสูงสุด${of})`];
}

// Compares the typed numbers with each other. Says nothing when a number it
// needs is missing, and never looks a value up: see CHECK_NOTE. The current is
// that of the whole circuit: every counted row in `loads` with the same panel
// and circuit number (clause 3.1.6.1 sums the loads on a circuit).
export function checkLines(row, loads = [row], panels = []) {
  const [cb, size, iz, length, mv] = CHECK_FIELDS.map(key => number(row[key]));
  const shared = row.circuit
    ? loads.filter(other => other.id !== row.id && !other.excluded && other.panel === row.panel && other.circuit === row.circuit &&
      (row.origin === PROPOSED || other.origin !== PROPOSED)) // an existing row is not judged by a proposal
    : [];
  const currents = [row, ...shared].map(checkAmps);
  const lines = [];
  const say = (fine, text) => lines.push(`${fine ? FINE : WARN} ${text}`);
  lines.push(...measuredLines(row.measuredAmps, cb, 'พิกัดเบรกเกอร์', 'ของวงจร'));
  const known = currents.every(value => value !== null);
  if (!known && shared.length && (cb > 0 || iz > 0 || mv > 0)) {
    say(false, `วงจรนี้มี ${currents.length} แถว และบางแถวยังคำนวณกระแสไม่ได้ จึงยังไม่เทียบกับกระแสของวงจร`);
  }
  // Compared as displayed, so the sentence never contradicts its own verdict.
  const amps = known ? up(currents.reduce((sum, value) => sum + value, 0)) : 0;
  const current = shared.length ? `กระแสรวมของวงจร (${currents.length} แถว)` : 'กระแสที่คำนวณ';
  const va = OUTLET_VA[row.kind];
  const outlet = outletAmps(row);
  if (va && (cb > 0 || iz > 0 || mv > 0)) {
    if (outlet === null) {
      say(false, 'แถวนี้เลือกชนิดเป็นเต้ารับใช้งานทั่วไป แต่ยังไม่มีจำนวนหรือแรงดัน หรือระบุเป็น 3 เฟส จึงไม่ได้คิดจุดละ ' + va + ' VA ให้ (ข้อ 3.1.6.3 หน้า PDF 74)');
    } else if (checkAmps(row) > outlet) {
      say(false, `กำลังที่กรอกให้กระแส ${round2(checkAmps(row))} A มากกว่า ${row.quantity} จุด × ${va} VA ÷ ${row.voltage} V = ${round2(outlet)} A จึงใช้ค่าที่มากกว่าในการเทียบ ตรวจว่าเป็นเต้ารับใช้งานทั่วไป (ข้อ 3.1.6.3) หรือเต้ารับของเครื่องใช้เฉพาะ (ข้อ 3.1.6.4)`);
    } else {
      lines.push(`เต้ารับใช้งานทั่วไปคิดจุดละ ${va} VA ตามข้อ 3.1.6.3 (หน้า PDF 74): ${row.quantity} จุด × ${va} VA ÷ ${row.voltage} V = ${round2(outlet)} A ใช้แทนกำลังที่กรอกเฉพาะในการเทียบ`);
    }
  }
  const motors = [row, ...shared].filter(item => item.kind === MOTOR).length;
  if (motors && (shared.length || number(row.quantity) > 1)) {
    if (cb > 0 || iz > 0 || size > 0) say(false, 'วงจรนี้มีมอเตอร์ร่วมกับโหลดอื่นหรือมีมอเตอร์มากกว่า 1 ตัว จึงไม่เทียบเบรกเกอร์และขนาดสายให้ ต้องตรวจตามบทที่ 6 เอง (ข้อ 6.3.7 หน้า PDF 174 สำหรับมอเตอร์หลายตัว ข้อ 6.3.8 หน้า PDF 175 สำหรับมอเตอร์ร่วมกับโหลดอื่น)');
  } else if (motors) {
    // ข้อ 3.1.1 sends motor branch circuits to chapter 6, so 3.1.3 and 3.1.4.2 are not applied.
    if (cb > 0) lines.push('วงจรย่อยของมอเตอร์ไม่อยู่ในข้อ 3.1 (ข้อ 3.1.1) จึงไม่เทียบพิกัดเบรกเกอร์ให้ เครื่องป้องกันของวงจรมอเตอร์ต้องตรวจตามบทที่ 6 เอง');
    const need = up(amps * 1.25);
    if (iz > 0 && amps > 0) {
      const basis = `ร้อยละ 125 ของกระแสที่คำนวณ ${amps} A = ${need} A (ข้อ 6.3.5.1 หน้า PDF 173)`;
      // Never "fine": the clause is about nameplate full-load current, which the app does not have.
      if (iz < need) say(false, `ขนาดกระแสของสาย ${iz} A ต่ำกว่า${basis}`);
      else lines.push(`ขนาดกระแสของสาย ${iz} A ไม่ต่ำกว่า${basis} แต่ยังสรุปไม่ได้: ข้อนี้ใช้พิกัดกระแสโหลดเต็มที่ของมอเตอร์ ซึ่งอาจมากกว่ากระแสที่คำนวณจากกำลังที่กรอก และมอเตอร์ที่ใช้งานไม่ต่อเนื่องใช้ตารางที่ 6-1`);
    }
    if (size > 0) say(size >= 1.5, `ขนาดสาย ${size} ตร.มม. ${size >= 1.5 ? 'ไม่เล็กกว่า' : 'เล็กกว่า'} 1.5 ตร.มม. ที่ข้อ 6.3.5.2 กำหนดสำหรับวงจรย่อยมอเตอร์`);
  } else {
    if (cb > 0 && amps > 0) say(cb >= amps, `พิกัดเบรกเกอร์ ${cb} A ${cb >= amps ? 'ไม่ต่ำกว่า' : 'ต่ำกว่า'}${current} ${amps} A (ข้อ 3.1.4.2)`);
    if (iz > 0 && cb > 0) say(iz >= cb, `ขนาดกระแสของสาย ${iz} A ${iz >= cb ? 'ไม่น้อยกว่า' : 'น้อยกว่า'}พิกัดเบรกเกอร์ ${cb} A (ข้อ 3.1.3)`);
    if (iz > 0 && amps > 0) say(iz >= amps, `ขนาดกระแสของสาย ${iz} A ${iz >= amps ? 'ไม่น้อยกว่า' : 'น้อยกว่า'}${current} ${amps} A (ข้อ 3.1.3)`);
    if (size > 0) say(size >= 2.5, `ขนาดสาย ${size} ตร.มม. ${size >= 2.5 ? 'ไม่เล็กกว่า' : 'เล็กกว่า'} 2.5 ตร.มม. ที่ข้อ 3.1.3 กำหนดสำหรับวงจรย่อย` +
      (va && size >= 1.5 && size < 2.5 ? ' (ข้อ 3.1.3 ให้ดูข้อ 6.2.5 หน้า PDF 172 ด้วย ซึ่งกำหนดขนาดสายสำหรับเต้ารับใช้งานทั่วไป 1 ชุดไม่เล็กกว่า 1.5 ตร.มม. ให้ตรวจว่าข้อใดใช้กับสายที่กรอก)' : ''));
  }
  if (mv > 0 && length > 0 && amps > 0) {
    const drop = mv * amps * length / 1000;
    const percent = up(drop / number(row.voltage) * 100);
    say(percent <= 5, `แรงดันตกช่วงสายนี้ = mV/A/m × I × L เที่ยวเดียว ÷ 1000 = ${mv} × ${amps} × ${length} ÷ 1000 = ${round2(drop)} V = ${percent}% ของแรงดันที่กรอก ${row.voltage} V ` +
      `(ข้อ 3.6 จำกัดรวมตลอดเส้นทางไม่เกิน 5% ${percent <= 5 ? 'ช่วงเดียวนี้ยังสรุปทั้งเส้นทางไม่ได้' : 'ช่วงเดียวนี้เกินแล้ว'})`);
    // Feeders from this row's panel upward, as far as panel records name each other.
    const chain = [];
    let panel = panels.find(item => item.name === row.panel);
    while (panel && !chain.includes(panel)) {
      chain.push(panel);
      const feeder = panel.fedFrom;
      panel = panels.find(item => item.name === feeder);
    }
    const parts = chain.map(item => feederPercent(item, loads, panels));
    if (panel) {
      say(false, 'ระเบียนตู้ของเส้นทางนี้บันทึกว่าป้อนวนกัน จึงไม่รวมแรงดันตกตลอดเส้นทาง');
    } else if (chain.length && row.origin === PROPOSED) {
      lines.push('แถวข้อเสนอปรับปรุงไม่ถูกรวมในกระแสสายป้อน จึงไม่รวมแรงดันตกตลอดเส้นทางให้');
    } else if (chain.length && parts.every(value => value !== null)) {
      const total = up(parts.reduce((sum, value) => sum + value, percent));
      const text = `แรงดันตกรวมตามช่วงที่บันทึก = วงจรย่อย ${percent}% + ${chain.map((item, i) => `สายป้อน ${item.name} ${parts[i]}%`).join(' + ')} = ${total}% ` +
        '(ข้อ 3.6 จำกัดไม่เกิน 5% นับจากเครื่องวัดหรือบริภัณฑ์ประธานแรงต่ำ ถ้ามีช่วงต้นทางที่ยังไม่ได้บันทึก ผลรวมจริงจะมากกว่านี้)';
      // Under the limit proves nothing while upstream segments may be missing: no "fine" tag.
      lines.push(total <= 5 ? text : `${WARN} ${text}`);
    }
  }
  return lines;
}

// Current a panel's feeder carries, from the typed rows: per line, the sum (plain, except where a row's kind asks for a table figure)
// of every counted, non-proposed row on this panel and on panels recorded as
// fed from it. A typed demand factor is applied here, at feeder level only.
export function feederLoad(name, loads, panels = []) {
  const names = new Set([name]);
  for (let grew = true; grew;) {
    grew = false;
    for (const panel of panels) {
      if (names.has(panel.fedFrom) && !names.has(panel.name)) { names.add(panel.name); grew = true; }
    }
  }
  const lines = { L1: 0, L2: 0, L3: 0 };
  const outlets = { L1: 0, L2: 0, L3: 0 };
  const load = { rows: 0, pending: 0, proposed: 0, withDf: 0, motors: 0, motorDf: 0, largestMotor: 0, motorFull: 0, motorNeed: 0, aircons: 0, cookers: 0, heaters: 0, homeCookers: 0, homeHeaters: 0, outletVa: 0, outletDf: 0, children: names.size - 1 };
  const cut = { L1: 0, L2: 0, L3: 0 };
  let largest = 0;
  const ranked = { cookers: { L1: [], L2: [], L3: [] }, heaters: { L1: [], L2: [], L3: [] }, homeHeaters: { L1: [], L2: [], L3: [] } };
  const homeCook = { L1: 0, L2: 0, L3: 0 };
  for (const row of loads) {
    if (!names.has(row.panel) || row.excluded) continue;
    if (row.origin === PROPOSED) { load.proposed += 1; continue; }
    const amps = checkAmps(row);
    // counted before the pending check: a motor row without a current must still raise the chapter 6 warning
    if (row.kind === MOTOR) load.motors += 1;
    if (amps === null) { load.pending += 1; continue; }
    if (row.kind === MOTOR) {
      // ข้อ 6.3.4: the largest motor is judged by full-load current; the app only has the current worked out per unit.
      largest = Math.max(largest, amps / (number(row.quantity) || 1));
    }
    const df = number(row.demandFactor);
    if (unitFraction(df)) load.withDf += 1;
    // ข้อ 6.3.9 lets a feeder be smaller only for motors that do not run together: the motor comparison takes every motor row in full.
    if (row.kind === MOTOR && unitFraction(df)) {
      load.motorDf += 1;
      for (const line of row.phase === '3P' ? ['L1', 'L2', 'L3'] : [row.phase]) cut[line] += amps * (1 - df);
    }
    load.rows += 1;
    if (OUTLET_VA[row.kind] && unitFraction(df)) load.outletDf += 1;
    // Table 3-2 covers receptacles counted at 180 VA each (ข้อ 3.2.3.3), and only when no DF was typed.
    const tabled = OUTLET_VA[row.kind] === 180 && !unitFraction(df) && amps === outletAmps(row);
    if (tabled) { load.outletVa += number(row.quantity) * 180; outlets[row.phase] += amps; continue; }
    // ตารางที่ 3-3 item 3 (หน้า PDF 77): room air conditioners at 75%, only when no DF was typed.
    const aircon = row.kind === AIRCON && !unitFraction(df);
    if (aircon) load.aircons += 1;
    // Cooking appliances and water heaters are ranked by unit current after the loop, only when no DF was typed.
    if (row.kind === HOME_COOKER && !unitFraction(df) && amps > 0) {
      load.homeCookers += 1;
      for (const line of row.phase === '3P' ? ['L1', 'L2', 'L3'] : [row.phase]) homeCook[line] += amps;
      continue;
    }
    // One [unit current, count] entry per row and line: a huge quantity must not become a huge array.
    if (RANKED[row.kind] && !unitFraction(df) && amps > 0) {
      const units = number(row.quantity) || 1;
      load[RANKED[row.kind][0]] += 1;
      for (const line of row.phase === '3P' ? ['L1', 'L2', 'L3'] : [row.phase]) ranked[RANKED[row.kind][0]][line].push([amps / units, units]);
      continue;
    }
    for (const line of row.phase === '3P' ? ['L1', 'L2', 'L3'] : [row.phase]) lines[line] += unitFraction(df) ? amps * df : aircon ? amps * 0.75 : amps;
  }
  // Ranked per line, not over the whole feeder: a unit in the feeder's top ranks is also in its own line's, so no line gets less than the feeder-wide ranking gives it.
  for (const [key, percents] of Object.values(RANKED)) for (const line of Object.keys(lines)) {
    let rank = 0;
    for (const [unit, count] of ranked[key][line].sort((a, b) => b[0] - a[0])) {
      const top = Math.min(count, percents.length - 1 - rank);
      for (let i = 0; i < top; i++) lines[line] += unit * percents[rank++];
      lines[line] += unit * (count - top) * percents[percents.length - 1];
    }
  }
  // Applied to each line's own total: 10 A + 30% of the rest is concave, so no line gets less than its share of the feeder-wide figure.
  for (const line of Object.keys(lines)) lines[line] += Math.min(homeCook[line], 10) + Math.max(homeCook[line] - 10, 0) * 0.3;
  // ตารางที่ 3-2: first 10 kVA at 100%, the rest at 50%, on this feeder's receptacle total.
  load.outletDemandVa = Math.min(load.outletVa, 10000) + Math.max(load.outletVa - 10000, 0) / 2;
  let full = 0;
  for (const line of Object.keys(lines)) {
    const raw = lines[line] + (load.outletVa ? outlets[line] * load.outletDemandVa / load.outletVa : 0);
    full = Math.max(full, raw + cut[line]);
    lines[line] = up(raw);
  }
  // A requirement is rounded UP to 0.01 A, so rounding never turns "below" into "not below".
  // no motor figures while any row is pending: a partial sum would read as complete
  if (load.motors && !load.pending) Object.assign(load, { largestMotor: round2(largest), motorFull: up(full), motorNeed: up(full + largest * 0.25) });
  // Panels with counted rows whose own feed is not recorded: they may hang off this feeder.
  const unlinked = [...new Set(loads.filter(row => !row.excluded && !names.has(row.panel)).map(row => row.panel))]
    .filter(other => !(panels.find(panel => panel.name === other) || {}).fedFrom);
  return { ...load, lines, amps: Math.max(lines.L1, lines.L2, lines.L3), unlinked };
}

// Voltage drop of a panel's feeder in percent, or null when a number is missing.
function feederPercent(panel, loads, panels) {
  const [length, mv, voltage] = ['feederLength', 'feederVd', 'feederVoltage'].map(key => number(panel[key]));
  const load = feederLoad(panel.name, loads, panels);
  if (!(length > 0 && mv > 0 && voltage > 0) || load.pending || !(load.amps > 0)) return null;
  return up(mv * load.amps * length / 1000 / voltage * 100);
}

// Feeder-level comparisons for one panel record. Same rules as checkLines.
export function feederLines(panel, loads, panels = []) {
  if (!panel || !(PANEL_CHECK_FIELDS.some(key => number(panel[key]) > 0) || number(panel.measuredAmps) !== null)) return [];
  const [cb, size, iz, length, mv, voltage] = PANEL_CHECK_FIELDS.map(key => number(panel[key]));
  const load = feederLoad(panel.name, loads, panels);
  const lines = [];
  const say = (fine, text) => lines.push(`${fine ? FINE : WARN} ${text}`);
  lines.push(...measuredLines(panel.measuredAmps, cb, 'พิกัดเบรกเกอร์เมน', 'ของตู้', load.pending ? 0 : load.amps));
  let amps = 0;
  if (load.pending) {
    say(false, `ยังเทียบกับกระแสของสายป้อนไม่ได้: มี ${load.pending} แถวที่ยังคำนวณกระแสไม่ได้`);
  } else if (load.amps > 0) {
    amps = load.amps;
    lines.push(`กระแสสายป้อนที่ใช้เทียบ = ${amps} A คือสายเส้นที่กระแสมากที่สุด (L1 ${load.lines.L1} A, L2 ${load.lines.L2} A, L3 ${load.lines.L3} A) บวกแบบเลขคณิตจาก ${load.rows} แถว` +
      `${load.children ? ` รวมตู้ที่รับไฟต่อจากตู้นี้ ${load.children} ตู้` : ''}${load.withDf ? ` ใช้ DF ที่กรอกใน ${load.withDf} แถว` : ''}${load.proposed ? ` ไม่รวมแถวข้อเสนอปรับปรุง ${load.proposed} แถว` : ''}`);
  }
  if (amps && load.outletVa > 10000) {
    lines.push(`เต้ารับใช้งานทั่วไปที่คิดจุดละ 180 VA รวม ${load.outletVa} VA ใช้ดีมานด์แฟกเตอร์ตามตารางที่ 3-2 สำหรับสถานที่ไม่ใช่ที่อยู่อาศัย (หน้า PDF 77: 10 kVA แรกร้อยละ 100 ส่วนที่เกินร้อยละ 50) เหลือ ${load.outletDemandVa} VA ในกระแสสายป้อนข้างต้น โดยลดกระแสของแถวเต้ารับทุกสายในสัดส่วนเดียวกัน`);
  }
  if (amps && load.aircons) {
    say(false, `เครื่องปรับอากาศแยกแต่ละห้อง ${load.aircons} แถว คิดร้อยละ 75 ในกระแสสายป้อนตามตารางที่ 3-3 ข้อ 3 โรงแรมและอาคารประเภทอื่น (ข้อ 3.2.3.4 หน้า PDF 76–77) อาคารที่อยู่อาศัย สำนักงาน และร้านค้า ตารางกำหนดร้อยละ 100 และเครื่องปรับอากาศแบบส่วนกลางให้ดูภาคผนวก ฌ. วงจรย่อยยังคิดเต็ม (ข้อ 3.2.3.6) ตรวจว่าอาคารเป็นประเภทนี้จริง และตารางไม่ได้กำหนดจำนวนเครื่องขั้นต่ำ ถ้าสายป้อนนี้จ่ายเครื่องปรับอากาศเพียงไม่กี่เครื่องให้คิดเต็ม แถวชนิดนี้ไม่ถูกนับเป็นมอเตอร์ตามบทที่ 6`);
  }
  const rankNote = 'จัดลำดับตามกระแสต่อเครื่องแยกแต่ละสายเส้น ซึ่งให้กระแสไม่น้อยกว่าการจัดลำดับรวมทั้งสายป้อน ตารางไม่ได้เขียนวิธีคิดแยกเฟสไว้ และแอปใช้กระแสที่คำนวณจากกำลังที่กรอก ไม่ใช่กระแสที่วัดจริง อาคารที่อยู่อาศัยใช้กฎอื่น (ข้อ 1 ของตาราง) การจัดประเภทอาคารและชนิดโหลดเป็นการเลือกของผู้ใช้ แอปไม่ได้ตรวจ วงจรย่อยยังคิดเต็ม (ข้อ 3.2.3.6)';
  if (amps && load.cookers) {
    say(false, `เครื่องหุงต้มอาหาร ${load.cookers} แถว คิดในกระแสสายป้อนตามตารางที่ 3-3 ข้อ 2 และ 3 (ข้อ 3.2.3.4 หน้า PDF 76–77): กระแสใช้งานจริงของตัวที่ใหญ่ที่สุด ตัวใหญ่รองลงมาร้อยละ 80 ตัวที่เหลือร้อยละ 60 ${rankNote}`);
  }
  if (amps && load.heaters) {
    say(false, `เครื่องทำน้ำร้อน ${load.heaters} แถว คิดในกระแสสายป้อนตามตารางที่ 3-3 ข้อ 2 และ 3 (ข้อ 3.2.3.4 หน้า PDF 76–77): สองตัวแรกที่ใหญ่ที่สุดร้อยละ 100 ตัวที่เหลือร้อยละ 25 ${rankNote}`);
  }
  const homeNote = 'ตารางไม่ได้เขียนวิธีคิดแยกเฟสไว้ แอปคิดแยกแต่ละสายเส้น ซึ่งให้กระแสไม่น้อยกว่าการคิดรวมทั้งสายป้อนแล้วแบ่งตามสัดส่วน และใช้กระแสที่คำนวณจากกำลังที่กรอก ไม่ใช่กระแสที่วัดจริง การจัดว่าเป็นอาคารที่อยู่อาศัยเป็นการเลือกของผู้ใช้ แอปไม่ได้ตรวจ วงจรย่อยยังคิดเต็ม (ข้อ 3.2.3.6) ดีมานด์แฟกเตอร์ของแสงสว่างที่พักอาศัย (ตารางที่ 3-1) และเต้ารับตามข้อ 3.2.3.5 แอปไม่ได้ใช้ให้';
  if (amps && load.homeCookers) {
    say(false, `เครื่องหุงต้มอาหารในอาคารที่อยู่อาศัย ${load.homeCookers} แถว คิดในกระแสสายป้อนตามตารางที่ 3-3 ข้อ 1 (ข้อ 3.2.3.4 หน้า PDF 76–77): 10 แอมแปร์ + ร้อยละ 30 ของส่วนที่เกิน 10 แอมแปร์ ตารางไม่ได้บอกว่า 10 แอมแปร์นี้คิดต่ออะไร แอปคิดครั้งเดียวต่อสายเส้นสำหรับทุกแถวของสายป้อนนี้ รวมตู้ย่อยและแถวที่จำนวนมากกว่า 1 ถ้าสายป้อนนี้จ่ายที่อยู่อาศัยหลายหลัง ค่านี้อาจต่ำกว่าการคิดแยกแต่ละหลัง ${homeNote}`);
  }
  if (amps && load.homeHeaters) {
    say(false, `เครื่องทำน้ำร้อนในอาคารที่อยู่อาศัย ${load.homeHeaters} แถว คิดในกระแสสายป้อนตามตารางที่ 3-3 ข้อ 1 (ข้อ 3.2.3.4 หน้า PDF 76–77): ตารางเขียนว่ากระแสใช้งานจริงของสองตัวแรกที่ใช้งาน + ร้อยละ 25 ของตัวที่เหลือทั้งหมด แอปไม่รู้ว่าตัวใดใช้งานก่อน จึงคิดสองตัวที่กระแสมากที่สุดเต็มและตัวที่เหลือร้อยละ 25 ${homeNote}`);
  }
  if (load.outletDf) {
    say(false, `มี ${load.outletDf} แถวเต้ารับที่กรอก DF เอง ข้อ 3.2.3.3 (หน้า PDF 76) อนุญาตดีมานด์แฟกเตอร์ของเต้ารับตามตารางที่ 3-2 ได้เฉพาะเต้ารับที่คิดไม่เกิน 180 VA ค่าที่กรอกถูกใช้ในการคิดกระแสสายป้อน`);
  }
  if (!load.pending && !amps && (cb > 0 || iz > 0 || mv > 0)) lines.push('ยังไม่มีแถวโหลดที่นับรวมให้คิดกระแสสายป้อน (แถวข้อเสนอปรับปรุงและแถว 0 W ไม่นับ)');
  // ข้อ 6.3.7 and 6.3.8 (หน้า PDF 174–175): every motor plus 25% of the largest, plus the other loads. The 25% is added to the heaviest line whichever line that motor is on.
  const need = load.motorNeed;
  const motorNeed = !(load.motors && amps > 0 && iz > 0) ? '' : !(load.largestMotor > 0) ? ' กระแสของแถวมอเตอร์เป็น 0 A (กำลังหรือจำนวนเป็น 0) จึงยังไม่มีค่าเทียบตามข้อ 6.3.7' : ` เทียบเบื้องต้น: กระแสสายป้อนเมื่อคิดแถวมอเตอร์เต็ม ${load.motorFull} A + ร้อยละ 25 ของมอเตอร์ตัวใหญ่ที่สุด ${load.largestMotor} A = ${need} A (ปัดขึ้น) ขนาดกระแสของสายป้อน ${iz} A ${iz >= need ? 'ไม่ต่ำกว่า' : 'ต่ำกว่า'}ค่านี้ แต่ยังสรุปไม่ได้: ข้อ 6.3.4 และ 6.3.7 ใช้พิกัดกระแสโหลดเต็มที่ของมอเตอร์ แอปใช้กระแสต่อเครื่องที่คำนวณจากกำลังที่กรอก บวกร้อยละ 25 เข้ากับสายเส้นที่กระแสมากที่สุดไม่ว่ามอเตอร์ตัวนั้นต่ออยู่เฟสใด ไม่ได้คิดมอเตอร์ใช้งานไม่ต่อเนื่องตามตารางที่ 6-1 (ข้อ 6.3.7.1) เครื่องปรับอากาศแยกห้องไม่ถูกนับเป็นมอเตอร์ในค่านี้${load.motorDf ? ` DF ที่กรอกในแถวมอเตอร์ ${load.motorDf} แถวไม่ถูกใช้ในค่านี้ เพราะข้อ 6.3.9 ยอมให้สายป้อนเล็กลงได้เฉพาะมอเตอร์ที่ใช้งานไม่พร้อมกัน ซึ่งแอปไม่รู้` : ''} เครื่องป้องกันของวงจรมอเตอร์ไม่ได้เทียบ`;
  if (load.motors) {
    say(false, `สายป้อนนี้จ่ายวงจรมอเตอร์ ${load.motors} แถว ขนาดสายป้อนที่จ่ายมอเตอร์ต้องตรวจตามบทที่ 6 เอง (ข้อ 6.3.7 ให้บวกร้อยละ 25 ของมอเตอร์ตัวใหญ่ที่สุด ข้อ 6.3.8 และ 6.3.9 หน้า PDF 175 สำหรับมอเตอร์ร่วมกับโหลดอื่นและมอเตอร์ที่ใช้งานไม่พร้อมกัน) ส่วนเพิ่มนี้ยังไม่ได้รวมในกระแสที่ใช้เทียบตามข้อ 3.2.1 และ 3.2.2 และในแรงดันตกของสายป้อน` + motorNeed);
  }
  if (load.unlinked.length) {
    say(false, `มี ${load.unlinked.length} ตู้ที่ยังไม่ได้บันทึกว่ารับไฟจากไหน (${load.unlinked.join(', ')}) ถ้าตู้เหล่านี้รับไฟจากตู้นี้ กระแสสายป้อนจริงจะมากกว่าที่ใช้เทียบ`);
  }
  // On a feeder that supplies motors the load of ข้อ 3.2.1 and 3.2.2 is set by chapter 6, so these two lines are never tagged fine.
  const plain = (fine, text) => (fine && load.motors ? lines.push(`${text} แต่ยังสรุปไม่ได้เพราะสายป้อนนี้จ่ายมอเตอร์ (ดูบรรทัดของบทที่ 6)`) : say(fine, text));
  if (cb > 0 && amps > 0) plain(cb >= amps, `พิกัดเบรกเกอร์เมน ${cb} A ${cb >= amps ? 'ไม่ต่ำกว่า' : 'ต่ำกว่า'}กระแสสายป้อน ${amps} A (ข้อ 3.2.2)`);
  if (iz > 0 && cb > 0) say(iz >= cb, `ขนาดกระแสของสายป้อน ${iz} A ${iz >= cb ? 'ไม่น้อยกว่า' : 'น้อยกว่า'}พิกัดเบรกเกอร์เมน ${cb} A (ข้อ 3.2.1)`);
  if (iz > 0 && amps > 0) plain(iz >= amps, `ขนาดกระแสของสายป้อน ${iz} A ${iz >= amps ? 'ไม่น้อยกว่า' : 'น้อยกว่า'}กระแสสายป้อน ${amps} A (ข้อ 3.2.1)`);
  if (size > 0) say(size >= 4, `ขนาดสายป้อน ${size} ตร.มม. ${size >= 4 ? 'ไม่เล็กกว่า' : 'เล็กกว่า'} 4 ตร.มม. ที่ข้อ 3.2.1 กำหนดสำหรับสายป้อน`);
  if (mv > 0 && length > 0 && voltage > 0 && amps > 0) {
    const percent = feederPercent(panel, loads, panels);
    say(percent <= 5, `แรงดันตกของสายป้อน = mV/A/m × I × L เที่ยวเดียว ÷ 1000 = ${mv} × ${amps} × ${length} ÷ 1000 = ${round2(mv * amps * length / 1000)} V = ${percent}% ของแรงดันที่กรอก ${panel.feederVoltage} V ` +
      `(ข้อ 3.6 จำกัดรวมตลอดเส้นทางไม่เกิน 5% ${percent <= 5 ? 'ช่วงเดียวนี้ยังสรุปทั้งเส้นทางไม่ได้' : 'ช่วงเดียวนี้เกินแล้ว'})`);
  }
  return lines;
}

// Where the row's values came from. Kept apart from calcLines so the page can
// show the arithmetic alone while typing.
export function provenanceLines(row) {
  const lines = [`ที่มาและสถานะของทั้งแถว: ${row.source || PENDING} · ${row.status} · ${row.origin}${row.kind ? ` · ชนิดโหลดที่ใช้เทียบ: ${row.kind}` : ''}`];
  const own = Object.entries(row.sources || {}).map(([key, value]) => `${LABELS[key]}: ${value}`);
  if (own.length) lines.push(`ที่มารายค่า: ${own.join(' · ')}`);
  const states = Object.entries(row.statuses || {}).map(([key, value]) => `${LABELS[key]}: ${value}`);
  if (states.length) lines.push(`สถานะรายค่า (ต่างจากสถานะของแถว): ${states.join(' · ')}`);
  return lines;
}

// One line per replaced version, oldest first.
export function historyLines(row) {
  return (row.history || []).map(old => {
    const parts = LOAD_FIELDS.filter(([key]) => old[key] !== '' && old[key] !== undefined).map(([key, label]) => `${label}: ${old[key]}`);
    if (old.excluded) parts.push('ไม่นับรวม');
    for (const [key, value] of Object.entries(old.sources || {})) parts.push(`ที่มาของ${LABELS[key]}: ${value}`);
    for (const [key, value] of Object.entries(old.statuses || {})) parts.push(`สถานะของ${LABELS[key]}: ${value}`);
    return `รุ่นที่ใช้ถึง ${old.updatedAt || PENDING} — ${parts.join(' · ')}`;
  });
}

// Groups rows by panel in first-seen order. Watts are totalled per origin and
// never across origins: an existing load and its proposed replacement are not
// one installed load. Totals cover included rows only and count the rows that
// could not be added, so a total is never read as complete when it is not.
export function summarize(loads, panels = []) {
  const groups = new Map();
  for (const row of loads) {
    if (!groups.has(row.panel)) {
      groups.set(row.panel, { panel: row.panel, rows: [], byOrigin: {}, pendingWatts: 0, excluded: 0, warnings: 0 });
    }
    const group = groups.get(row.panel);
    const calc = computeLoad(row);
    group.rows.push({ row, calc });
    if (row.excluded) { group.excluded += 1; continue; }
    group.warnings += checkLines(row, loads, panels).filter(line => line.startsWith(WARN)).length;
    if (calc.watts === null) { group.pendingWatts += 1; continue; }
    const total = group.byOrigin[row.origin] ||= { watts: 0, byPhase: {}, demandWatts: 0, demandRows: 0, rows: 0 };
    total.rows += 1;
    total.watts += calc.watts;
    const phase = row.phase || PENDING;
    total.byPhase[phase] = (total.byPhase[phase] || 0) + calc.watts;
    if (calc.demandWatts !== null) {
      total.demandWatts += calc.demandWatts;
      total.demandRows += 1;
    }
  }
  for (const group of groups.values()) {
    group.warnings += feederLines(panels.find(panel => panel.name === group.panel), loads, panels).filter(line => line.startsWith(WARN)).length;
  }
  return [...groups.values()];
}

export function validatePanel(input) {
  if (!isObject(input)) return { ok: false, errors: ['ข้อมูลตู้ไม่ถูกต้อง'] };
  const errors = [];
  checkFields(input, PANEL_FIELDS, errors);
  if (String(input.name ?? '').trim() === '') errors.push('ต้องระบุชื่อตู้/แผง');
  if (String(input.status ?? '').trim() !== '' && !STATUSES.includes(input.status)) errors.push(`สถานะ "${input.status}" ไม่อยู่ในรายการที่ระบบรองรับ`);
  if (String(input.measuredAmps ?? '').trim() !== '' && number(input.measuredAmps) === null) errors.push('กระแสที่วัดได้ที่เมนต้องเป็นตัวเลขที่ไม่ติดลบ หรือเว้นว่างถ้ายังไม่ได้วัด');
  for (const key of PANEL_CHECK_FIELDS) {
    if (String(input[key] ?? '').trim() !== '' && !(number(input[key]) > 0)) errors.push(`${PANEL_LABELS[key]}ต้องเป็นตัวเลขมากกว่า 0 หรือเว้นว่างถ้ายังไม่ทราบ`);
  }
  if (input.history !== undefined && !(Array.isArray(input.history) && input.history.length <= MAX_HISTORY && input.history.every(isObject))) {
    errors.push('ประวัติการแก้ไขข้อมูลตู้ไม่ถูกต้อง');
  } else {
    for (const old of input.history || []) checkFields(old, PANEL_FIELDS, errors);
  }
  return { ok: errors.length === 0, errors };
}

function panelValues(input) {
  const panel = {};
  for (const [key, , max] of PANEL_FIELDS) panel[key] = text(input[key], max);
  panel.status ||= STATUSES[0];
  return panel;
}

// Same contract as reviseLoad, for a panel record.
export function revisePanel(current, edited, { now = new Date() } = {}) {
  const { history = [], id, createdAt, updatedAt, ...previous } = current;
  if (same(panelValues(previous), panelValues(edited))) return null;
  if (history.length >= MAX_HISTORY) throw new Error(FULL);
  return normalizePanel({ ...edited, id, createdAt, updatedAt: undefined, history: [...history, { ...previous, updatedAt }] }, { now });
}

export function normalizePanel(input, { now = new Date() } = {}) {
  const panel = { id: cleanId(input.id) || newId(), ...panelValues(input) };
  // Replaced versions of the record, oldest first; see reviseLoad.
  panel.history = (Array.isArray(input.history) ? input.history : []).slice(-MAX_HISTORY).map(old => {
    const copy = { updatedAt: text(old.updatedAt, 40) };
    for (const [key, , max] of PANEL_FIELDS) copy[key] = text(old[key], max);
    return copy;
  });
  const stamp = new Date(now).toISOString();
  panel.createdAt = text(input.createdAt, 40) || stamp;
  panel.updatedAt = text(input.updatedAt, 40) || stamp;
  return panel;
}

// Same policy as survey records: an existing row is never overwritten.
function merge(existing, incoming, validate, normalize, clash, now) {
  const ids = new Set(existing.map(row => row.id));
  const taken = [...existing];
  const added = [];
  const duplicates = [];
  const invalid = [];
  // names the refused row (panel and circuit, or panel name) so the user can find it in the backup file
  const who = raw => {
    const parts = isObject(raw) ? [raw.panel ?? raw.name, raw.circuit].filter(value => typeof value === 'string' && value.trim()).map(value => value.trim().slice(0, 40)) : [];
    return parts.length ? `${parts.join(' วงจร ')}: ` : '';
  };
  for (const raw of incoming) {
    const check = validate(raw);
    if (!check.ok) { invalid.push({ reason: who(raw) + check.errors.slice(0, 20).join(' / ').slice(0, 2000) }); continue; }
    const id = cleanId(raw.id);
    if (!id) { invalid.push({ reason: `${who(raw)}รายการไม่มีรหัส` }); continue; }
    const row = normalize(raw, { now });
    if (ids.has(id) || taken.some(other => clash(other, row))) { duplicates.push({ id }); continue; }
    ids.add(id);
    taken.push(row);
    added.push(row);
  }
  return { added, duplicates, invalid };
}

export const mergeLoads = (existing, incoming, { now = new Date() } = {}) =>
  merge(existing, incoming, validateLoad, normalizeLoad, () => false, now);

// One record per panel name: a second record for a name already described is
// reported as a duplicate instead of silently competing with the first.
export const mergePanels = (existing, incoming, { now = new Date() } = {}) =>
  merge(existing, incoming, validatePanel, normalizePanel, (a, b) => a.name === b.name, now);
