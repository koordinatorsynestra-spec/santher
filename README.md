# Santer Workspace

Internal Operating System & Financial Workspace untuk manajemen operasional, kontrol keuangan, sumber daya manusia, dan pelaporan eksekutif lintas empat unit kreatif **Santer Workspace**:

- **Synestra** *(Studio)*
- **Imajiro** *(Studio)*
- **Clove** *(Studio)*
- **Graviora** *(Project)*

---

## Ringkasan Modul Utama

- **Executive Overview & Leaderboard:** Konsolidasi performa lintas unit, omzet bulanan, margin laba bersih, serta perbandingan antar-periode berbasis satu mesin hitung finansial (`lib/finance-engine.ts`).
- **Daily Operations Sheet:** Pencatatan *Inbox Progress*, *Order Progress* (perhitungan potongan platform deterministik VGen/Ko-fi/Etsy/Fiverr/LTK), *Period Carry-Over* otomatis, dan *Outsource 30% Budget Guardrail*.
- **Weekly & Monthly Reports + Export PDF 16:9:** Sinkronisasi otomatis capaian mingguan `W1–W4`, grafik MRG 5-bulan berjalan, serta generator laporan siap presentasi (`@react-pdf/renderer`, PNG, CSV, DOC) beridentitas monogram **SW**.
- **Renstra & KPI Tracking:** Papan Rencana Strategis bulanan per unit dan pilar KPI kustom per akun marketplace.
- **Financial Forecasting, Cash & Verified Equity:** Proyeksi pengeluaran berbasis CPM, verifikasi posisi kas & ekuitas beserta lampiran bukti screenshot terproteksi (`proofs`), *Kalender Pembayaran*, *Financial Rumah Tangga*, serta *Mutasi Gaji & Invoice* (*Payroll Database* + tanda tangan digital).
- **HR Directory & Document Vault:** Roster personel aktif, talent produksi, direktori freelance, serta brankas arsip dokumen HR terisolasi (`hr-vault`).
- **4-Tier RBAC & Passwordless Email OTP:** Isolasi akses ketat berbasis `public.users.tier` (`1`–`4`), batas cakupan studio/akun, *Lock Periode*, *Audit Trail* (`fn_log_audit()`), dan Edge Middleware session verification.

---

## Tech Stack

- **Framework:** Next.js 14 (App Router) & React 18
- **Bahasa & Styling:** TypeScript, Tailwind CSS
- **Backend, Auth & Storage:** Supabase (PostgreSQL + RLS + Storage + Passwordless OTP)
- **Email Transport:** Resend Custom SMTP (melalui Supabase Auth)
- **Reporting & Charts:** `@react-pdf/renderer`, `jspdf`, `html-to-image`, `recharts`
- **Testing:** Vitest (`npx vitest run`)

---

## Quick Start

### 1. Pengembangan Lokal

```powershell
npm install
Copy-Item .env.example .env.local
# Isi NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY, MW_VERIFY_SECRET
npm run dev
```

Buka `http://localhost:3000`. Untuk preview antarmuka secara lokal, Anda juga dapat menggunakan jalur uji coba sesuai panduan di [`HANDOVER.md`](./HANDOVER.md).

### 2. Verifikasi Kualitas & Build

```powershell
npx vitest run; if ($LASTEXITCODE -eq 0) { npx tsc --noEmit }; if ($LASTEXITCODE -eq 0) { npm run build }
```

### 3. Deploy Mandiri (Beli Putus)

Lihat [`.env.example`](./.env.example) untuk daftar environment variables lengkap dan [`HANDOVER.md`](./HANDOVER.md) untuk panduan menyeluruh setup Supabase SQL, Storage bucket migration, Resend SMTP, dan deploy ke Vercel.

---

## Kredit & Ketentuan Perubahan Source Code (Credits & Modification Policy)

> [!IMPORTANT]
> **Seluruh arsitektur inti dan kode sumber asli perangkat lunak ini diciptakan oleh _CircleLine HeadQuarter_ dan _Abednego (AbedNego Galih Krisditama)_.**
>
> **Kebijakan Modifikasi & Atribusi:**
> - Seluruh deployment, fork, repositori, serta dokumentasi **wajib mempertahankan kredit & atribusi** kepada **CircleLine HeadQuarter** dan **Abednego** sebagai Pencipta Asli.
> - **Setiap perubahan, modifikasi, penambahan fitur, refaktorisasi, maupun fork source code WAJIB mendapatkan konfirmasi terlebih dahulu dan izin tertulis eksplisit dari CircleLine HeadQuarter dan Abednego** sebelum dikerjakan atau dideploy.
> - Dilarang menyalin, mendistribusikan ulang, atau memperjualbelikan source code ini kepada pihak ketiga tanpa persetujuan tertulis dari keduanya.
>
> Ketentuan hukum lengkap tercantum pada berkas [`./LICENSE`](./LICENSE).
