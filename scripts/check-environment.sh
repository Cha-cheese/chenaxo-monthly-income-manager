#!/usr/bin/env bash
# Monthly Income Manager — development environment checker (macOS / Linux)
set +e

GREEN='\033[0;32m'; YELLOW='\033[1;33m'; RED='\033[0;31m'; BLUE='\033[0;34m'; RESET='\033[0m'
PASS=0; WARN=0; FAIL=0
pass(){ printf "${GREEN}[PASS]${RESET} %s\n" "$1"; PASS=$((PASS+1)); }
warn(){ printf "${YELLOW}[WARN]${RESET} %s\n" "$1"; WARN=$((WARN+1)); }
fail(){ printf "${RED}[MISSING]${RESET} %s\n" "$1"; FAIL=$((FAIL+1)); }
section(){ printf "\n${BLUE}== %s ==${RESET}\n" "$1"; }

section "เครื่องและระบบปฏิบัติการ"
uname_s=$(uname -s 2>/dev/null)
uname_m=$(uname -m 2>/dev/null)
printf "OS: %s | Architecture: %s\n" "$uname_s" "$uname_m"
if [ "$uname_s" = "Darwin" ]; then pass "macOS detected"; else warn "ไม่ได้ใช้ macOS; คำสั่งบางอย่างอาจต่างกัน"; fi
if [ "$uname_m" = "arm64" ]; then pass "Apple Silicon detected"; elif [ "$uname_m" = "x86_64" ]; then pass "Intel architecture detected"; else warn "ไม่รู้จัก architecture: $uname_m"; fi

section "เครื่องมือพื้นฐาน"
if command -v node >/dev/null 2>&1; then
  node_v=$(node -p 'process.versions.node' 2>/dev/null)
  printf "Node.js: %s\n" "$node_v"
  NODE_OK=$(node -e 'const [a,b]=process.versions.node.split(".").map(Number); process.exit((a>22 || (a===22 && b>=12) || (a===20 && b>=19) || a===24 || a===26) ? 0 : 1)' 2>/dev/null)
  if [ $? -eq 0 ]; then pass "Node.js version meets Vite requirement (20.19+ or 22.12+)"; else warn "Node.js อาจเก่าเกินไปสำหรับ Vite รุ่นปัจจุบัน; แนะนำ LTS รุ่นปัจจุบัน"; fi
else fail "Node.js ไม่พบ — ติดตั้งจาก https://nodejs.org/"; fi

if command -v npm >/dev/null 2>&1; then printf "npm: %s\n" "$(npm -v)"; pass "npm installed"; else fail "npm ไม่พบ (ปกติมาพร้อม Node.js)"; fi
if command -v git >/dev/null 2>&1; then printf "Git: %s\n" "$(git --version)"; pass "Git installed"; else fail "Git ไม่พบ — ติดตั้ง Xcode Command Line Tools ด้วย: xcode-select --install"; fi
if command -v code >/dev/null 2>&1; then pass "VS Code command 'code' available"; else warn "ไม่พบคำสั่ง code — VS Code อาจติดตั้งแล้วแต่ยังไม่ได้เปิด Shell Command"; fi
if command -v brew >/dev/null 2>&1; then printf "Homebrew: %s\n" "$(brew --version | head -n 1)"; pass "Homebrew installed"; else warn "Homebrew ไม่พบ (ไม่จำเป็นสำหรับการรันเว็บ แต่มีประโยชน์บน Mac)"; fi

section "เครื่องมือเสริม"
if command -v supabase >/dev/null 2>&1; then printf "Supabase CLI: %s\n" "$(supabase --version 2>/dev/null)"; pass "Supabase CLI installed"; else warn "ยังไม่พบ Supabase CLI — ยังไม่จำเป็นสำหรับการเชื่อม Supabase Cloud ขั้นแรก"; fi
if command -v docker >/dev/null 2>&1; then printf "Docker: %s\n" "$(docker --version 2>/dev/null)"; if docker info >/dev/null 2>&1; then pass "Docker engine running"; else warn "พบ Docker CLI แต่ Docker Engine ยังไม่ทำงาน"; fi; else warn "Docker ไม่พบ — จำเป็นเฉพาะเมื่อจะรัน Supabase local stack"; fi
if [ -d "/Applications/OrbStack.app" ]; then pass "OrbStack app found"; else warn "OrbStack ไม่พบ (เป็นทางเลือกแทน Docker Desktop สำหรับ local Supabase)"; fi

section "ตรวจโฟลเดอร์โปรเจกต์"
if [ -f "package.json" ]; then
  pass "พบ package.json ใน $(pwd)"
  node -e 'const p=require("./package.json"); console.log("Project:",p.name||"(unnamed)"); console.log("Scripts:",Object.keys(p.scripts||{}).join(", ")||"none"); console.log("Dependencies:",Object.keys(p.dependencies||{}).join(", ")||"none"); console.log("Dev dependencies:",Object.keys(p.devDependencies||{}).join(", ")||"none")'
else fail "ไม่พบ package.json — เปิด Terminal ในโฟลเดอร์โปรเจกต์ก่อนรันสคริปต์"; fi
if [ -d "node_modules" ]; then pass "พบ node_modules (เคยติดตั้ง dependencies แล้ว)"; else warn "ไม่พบ node_modules — ต้องรัน npm install ในโฟลเดอร์โปรเจกต์"; fi
if [ -f "package-lock.json" ]; then pass "พบ package-lock.json"; else warn "ไม่พบ package-lock.json — จะถูกสร้างเมื่อรัน npm install"; fi
if [ -f ".env.local" ] || [ -f ".env" ]; then pass "พบไฟล์ environment (.env.local หรือ .env) — อย่าแชร์ค่า secret"; else warn "ยังไม่พบ .env/.env.local — สร้างหลังจากสร้าง Supabase project"; fi

section "สรุป"
printf "ผ่าน: %s | ควรตรวจเพิ่ม: %s | ยังขาด: %s\n" "$PASS" "$WARN" "$FAIL"
if [ "$FAIL" -gt 0 ]; then printf "${RED}ติดตั้งรายการที่ขาดก่อนเริ่มพัฒนา${RESET}\n"; exit 1; else printf "${GREEN}ตรวจเบื้องต้นเสร็จแล้ว — ส่งผลลัพธ์นี้กลับมาเพื่อวางขั้นตอนถัดไป${RESET}\n"; exit 0; fi
