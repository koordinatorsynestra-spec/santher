# Panduan Deploy Mandiri & Serah Terima — Santer Workspace

Dokumen ini merupakan panduan lengkap **beli-putus (self-hosted handover)** untuk menjalankan **Santer Workspace** di atas akun **GitHub**, **Supabase**, **Vercel**, **Resend**, dan **Domain** milik penuh Santer.

---

## 1. Prasyarat Akun & Infrastruktur

Siapkan akun aktif berikut atas nama perusahaan / pemilik Santer sebelum memulai proses deploy:

1. **GitHub**
   - Fork atau import repository Santer Workspace ke organisasi / akun GitHub milik Santer sebagai repository **Private**.
2. **Supabase (Database, Auth OTP, & Storage)**
   - Buat Project baru di [Supabase Dashboard](https://supabase.com/dashboard).
   - **Region yang Disarankan:**
     - **Seoul (`ap-northeast-2`)** — selaras langsung dengan konfigurasi default [`vercel.json`](file:///./vercel.json) (`"regions": ["icn1"]`), atau
     - **Singapore (`ap-southeast-1`)** — sangat cepat dari Indonesia (`Asia/Jakarta`).
3. **Vercel (Hosting Next.js & API Routes)**
   - Hubungkan akun Vercel ke repository GitHub Santer.
   - **Selaraskan Function Region Vercel dengan Region Database Supabase:**
     - Jika Supabase di **Seoul (`ap-northeast-2`)**, gunakan `"regions": ["icn1"]` pada [`vercel.json`](file:///./vercel.json).
     - Jika Supabase di **Singapore (`ap-southeast-1`)**, ubah [`vercel.json`](file:///./vercel.json) menjadi `"regions": ["sin1"]`.
   - Menyamakan region Vercel dan Supabase mencegah latensi lintas benua sehingga navigasi dashboard, Daily Sheet, dan sync terasa instan.
   - Pastikan versi Node.js di Vercel Project Settings berada pada rentang **`20.x`** (`>=20.0.0 <23.0.0` sesuai [`package.json`](file:///./package.json)).
4. **Resend (Pengirim Email OTP 6-Digit)**
   - Buat akun di [Resend](https://resend.com).
   - Tambahkan & verifikasi domain atau subdomain pengirim (contoh: `mail.domainanda.com`) melalui record DNS (`DKIM`, `SPF`, `DMARC`).
   - Buat **API Key** Resend dengan izin pengiriman email (*Sending access*).
5. **Domain Kustom Santer**
   - Akses panel DNS domain utama milik Santer untuk menghubungkan Vercel Custom Domain dan record DNS Resend.

---

## 2. Setup Database Supabase

Buka **Supabase Dashboard → SQL Editor** pada project baru Santer dan jalankan urutan berikut dengan tepat:

### Langkah 1 — Bangun Skema, RBAC, Triggers, RLS & Buckets (`001_santer_schema.sql`)

Salin seluruh isi file [`supabase/migrations/001_santer_schema.sql`](file:///./supabase/migrations/001_santer_schema.sql) ke **SQL Editor**, lalu klik **Run**.

File skema ini bersifat bersih dan idempoten, dan secara otomatis menyiapkan:
- Seluruh tabel inti: `users`, `studios`, `periods`, `monthly_snapshots`, `weekly_reports`, `ff_items`, `equity_records`, `inbox_entries`, `order_entries`, `outsource_projects`, `renstra_items`, `studio_talents`, `studio_freelancers`, `studio_payroll_databases`, `app_settings`, dan `audit_logs`.
- Seluruh fungsi keamanan `SECURITY DEFINER` RBAC (`get_my_tier`, `get_my_studio_ids`, `get_my_finance_studio_ids`, `user_can_access_studio`, dll.), trigger `fn_log_audit()`, serta `fn_enforce_period_lock()`.
- Kebijakan **Row-Level Security (RLS)** di seluruh tabel dan `storage.objects`.
- **5 Storage Buckets**:
  - Public: `logos`, `avatars`, `hub_files`
  - Private (hanya diakses lewat signed URL terverifikasi RBAC): `proofs`, `hr-vault`

### Langkah 2 — Jalankan Migrasi Data Historis (`002_santer_data.sql`)

> **Catatan Keamanan:** File `002_santer_data.sql` diserahkan terpisah di luar Git untuk menjaga kerahasiaan data finansial, slip gaji, serta data pribadi HR & personel Santer.

Setelah `001_santer_schema.sql` sukses dijalankan tanpa error:
1. Buka tab query baru di **Supabase SQL Editor**.
2. Jalankan `002_santer_data.sql` untuk memulihkan daftar akun Super Admin/staf (`public.users`), master 4 unit aktif (`synestra`, `imajiro`, `clove`, `graviora`), histori periode (`periods`, `weekly_reports`, `ff_items`, `equity_records`, `renstra_items`, `studio_payroll_databases`), serta konfigurasi modul.
3. Pastikan row akun Super Admin utama pada `public.users` memiliki `tier = 1` dan `is_active = true`:
   - `Fendi Ardha` (`tanyafendiardha@gmail.com`)
   - `Aqila Nofal Aflakhi` (`aqilanaufal45@gmail.com`)

### Langkah 3 — Upload Aset Supabase Storage & Sinkronisasi URL

Pindahkan aset media historis (jika melakukan migrasi dari project sebelumnya) menggunakan paket data serah terima terpisah ke 5 bucket Supabase Storage yang telah dibuat di Langkah 1:

1. Siapkan direktori paket data serah terima (yang diberikan secara privat di luar Git) dan pastikan berisi `002_santer_data.sql`, folder aset Storage, serta script `upload-storage.mjs`.
2. Jalankan perintah berikut dari terminal untuk mengunggah seluruh aset (`logos`, `avatars`, `hub_files`, `proofs`, `hr-vault`) ke project Supabase baru Santer:

```powershell
node upload-storage.mjs <NEW_SUPABASE_URL> <NEW_SERVICE_ROLE_KEY>
```

3. Pastikan di **Supabase Dashboard → Storage** kelima bucket sudah terisi sesuai struktur aslinya:
   - `logos` *(public)*
   - `avatars` *(public)*
   - `hub_files` *(public — bila ada lampiran Hub)*
   - `proofs` *(private — bukti SS saldo kas & ekuitas)*
   - `hr-vault` *(private — dokumen KTP/kontrak/NPWP staf HR)*
4. Catatan: Logo utama aplikasi untuk 4 unit (`synestra.png`, `imajiro.png`, `clove.png`, `graviora.png`) sudah tersedia langsung di folder `public/logos/` dalam repository, sedangkan bukti transaksi di `proofs` dan dokumen di `hr-vault` disimpan secara aman sebagai relative path / signed storage object.
5. **Jika terdapat URL absolut project Supabase lama** tersimpan di kolom `avatar_url`, `logo_url`, atau kolom bukti/dokumen, jalankan query update di SQL Editor (ganti `<OLD_REF>` dan `<NEW_REF>` dengan Project Reference ID lama dan baru):

```sql
UPDATE public.users
SET avatar_url = REPLACE(avatar_url, '<OLD_REF>.supabase.co', '<NEW_REF>.supabase.co')
WHERE avatar_url LIKE '%<OLD_REF>.supabase.co%';

UPDATE public.studios
SET logo_url = REPLACE(logo_url, '<OLD_REF>.supabase.co', '<NEW_REF>.supabase.co')
WHERE logo_url LIKE '%<OLD_REF>.supabase.co%';
```

---

## 3. Konfigurasi Auth & Email OTP

Santer Workspace menggunakan **Passwordless Email OTP (6-digit)** yang diproteksi whitelist database (`public.users`).

### A. Pengaturan URL Supabase Auth
Buka **Supabase Dashboard → Authentication → URL Configuration**:
- **Site URL:** `https://domain-workspace-santer.com` *(ganti sesuai domain produksi)*
- **Redirect URLs:** tambahkan:
  - `https://domain-workspace-santer.com/auth/callback`
  - `https://domain-workspace-santer.com/**`
  - `http://localhost:3000/auth/callback` *(bila ingin uji coba lokal)*

### B. Hubungkan Custom SMTP Resend
Buka **Supabase Dashboard → Project Settings → Authentication → SMTP Settings**:
- **Enable Custom SMTP:** `ON`
- **Sender email:** alamat email dari domain terverifikasi Resend (contoh: `no-reply@mail.domain-santer.com`)
- **Sender name:** `Santer Workspace`
- **Host:** `smtp.resend.com`
- **Port number:** `465`
- **Username:** `resend`
- **Password:** `<RESEND_API_KEY>` Anda

Pada **Authentication → Email Templates → Magic Link / OTP**:
- Pastikan isi template menampilkan token 6 digit dengan variabel `{{ .Token }}` (login page memverifikasi 6-digit OTP via `/api/auth/verify-otp`).
- Subjek disarankan: `Kode Login Santer Workspace — {{ .Token }}`

### C. Mekanisme Keamanan & Kuota OTP Harian
- **Strict Whitelist Gate:** Endpoint `/api/auth/request-otp` hanya memanggil pengiriman email bila alamat email terdaftar aktif (`is_active = true`) di tabel `public.users` dan tidak seluruh unitnya berstatus `Arsip`. Email luar otomatis ditolak (HTTP `403`) tanpa menghabiskan kuota email.
- **Anti-Spam & Kuota Siklus Harian:**
  - Server menerapkan **honeypot check**, batas burst jaringan (**10 request / 5 menit per IP**), serta **server cooldown 60 detik per email** sebelum meminta kode OTP baru.
  - Satu pengguna cukup login menggunakan OTP **1×** untuk satu siklus sesi aktif (kuota OTP hemat untuk pengiriman harian yang wajar) dan sesi tetap valid di browser hingga **reset mingguan setiap Senin pukul 07:00 WIB** (atau bila Super Admin menekan *Revoke Session* pada `/dashboard/admin`).

### D. Akun Preview & Uji Coba (`test@admin`)
- Untuk verifikasi antarmuka dan navigasi lengkap tanpa harus menunggu pengiriman email OTP atau sebelum Supabase/Resend terkonfigurasi penuh, tersedia jalur login uji coba dengan email `test@admin` dan kode akses 8-digit `55775577` (otomatis menerbitkan sesi Tier 1 Super Admin bertanda tangan HMAC via HTTP-only cookie).
- Jalur ini **mati secara default** (sejak 27 Des 2026) karena kodenya tercantum di repo publik. Untuk mengaktifkannya sementara (misalnya di Preview), tambahkan Environment Variable `ENABLE_TEST_ADMIN_BYPASS=true` pada Vercel Project Settings lalu redeploy; hapus lagi setelah selesai. Jangan aktifkan di Production.

---

## 4. Deploy ke Vercel

1. Masuk ke [Vercel Dashboard](https://vercel.com) dan klik **Add New → Project**.
2. Pilih repository GitHub **Santer Workspace** hasil fork/import milik Santer.
3. Pada bagian **Framework Preset**, pastikan terpilih **Next.js**.
4. Buka bagian **Environment Variables** dan salin seluruh variabel wajib dari [`.env.example`](file:///./.env.example):
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - `SUPABASE_SERVICE_ROLE_KEY`
   - `MW_VERIFY_SECRET` *(isi dengan hex acak minimal 32–64 karakter)*
5. Klik **Deploy** dan tunggu proses build hingga selesai (*Compiled successfully*).
6. Masuk ke **Project Settings → Domains**, tambahkan domain milik Santer, lalu ikuti instruksi `CNAME` / `A Record` pada panel DNS Anda.

---

## 5. Checklist Verifikasi Pertama Kali

Setelah deploy selesai dan domain aktif dengan HTTPS, lakukan verifikasi berikut secara berurutan:

- [ ] **Halaman Publik (`/`):** Pastikan portal `SANTER WORKSPACE` tampil bersih dengan canvas vektor kinetik dalam mode Dark maupun Light, tanpa kebocoran data internal.
- [ ] **Login Perdana Super Admin (`/login`):**
  - Masuk menggunakan email **Fendi Ardha** (`tanyafendiardha@gmail.com`) dan/atau **Aqila Nofal Aflakhi** (`aqilanaufal45@gmail.com`).
  - Pastikan kode OTP 6-digit tiba di inbox dari sender Resend dan verifikasi berhasil menuju `/dashboard/overview`.
- [ ] **Verifikasi 4 Unit Aktif:** Buka Overview / Administrasi Studio (`/dashboard/admin`) dan pastikan tepat 4 unit berstatus `Aktif`: **Synestra** (`Studio`), **Imajiro** (`Studio`), **Clove** (`Studio`), dan **Graviora** (`Project`).
- [ ] **Cek Modul Operasional & Keuangan:**
  - **Daily Sheet (`/dashboard/ops/daily`):** Pastikan tabel akun, input Inbox/Order, dan penyimpanan ke Supabase berjalan normal.
  - **HR & Database (`/dashboard/ops/hr`):** Cek daftar personel aktif, avatar, serta akses dokumen terproteksi (`hr-vault`).
  - **Posisi Kas & Ekuitas (`/dashboard/finance/equity`):** Pastikan gambar bukti SS (`proofs`) termuat melalui signed URL aman.
  - **General Report & Export PDF (`/dashboard/reports` / Weekly / Monthly):** Uji unduh laporan PDF 16:9 dan pastikan header monogram **SW** + prefix nama file `Santer_*` tampil rapi.
- [ ] **Cek Manajemen Akses (`/dashboard/admin`):** Uji penambahan/pengubahan tier user dan fitur *Lock Periode* untuk memastikan proteksi RBAC Tier 1–4 berjalan penuh.

---

## 6. Lisensi, Kredit & Ketentuan Perubahan Source Code

Hak guna operasional perangkat lunak ini diberikan secara eksklusif kepada **Santer Workspace** di bawah skema serah terima **beli putus**.

- **Kredit Pencipta:** Seluruh atribusi pencipta asli di berkas [`LICENSE`](file:///./LICENSE) dan [`README.md`](file:///./README.md) wajib dipertahankan di repositori, fork, maupun dokumentasi internal.
- **Konfirmasi Perubahan Kode:** Setiap perubahan, modifikasi, refaktorisasi, penambahan fitur, maupun fork terhadap source code wajib melalui konfirmasi terlebih dahulu dan persetujuan tertulis dari pencipta asli sesuai syarat di [`LICENSE`](file:///./LICENSE).
- **Kerahasiaan & Larangan Redistribusi:** Dilarang mendistribusikan ulang, mempublikasikan ke repositori publik, atau memindahtangankan source code kepada pihak ketiga mana pun.
