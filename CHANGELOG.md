# Changelog

Semua perubahan penting pada Solve Anything.
Format mengikuti [Keep a Changelog](https://keepachangelog.com/) dan
[Semantic Versioning](https://semver.org/).

## [2.4.5] - 2026-12-09

### Security
- **Panel markup parsed in an inert `<template>`.** `ui.js` no longer assigns
  raw HTML to the live shadow root: the static markup constant is parsed into
  a detached `<template>` and the fragment is then appended. Dynamic content
  (answer, chat bubbles, status, version) continues to use `textContent` /
  `.value`, so page text and AI output can never become HTML.
- **Regression tests.** `test/static-markup.test.js` fails if the markup
  constant gains an interpolation, an inline event handler or a
  `javascript:` URL, or if a second HTML sink appears. Harness `t16` sends
  `<img onerror>` / `<script>` payloads through the chat and answer paths and
  asserts that no node is created and no script runs.

## [2.4.4] - 2026-12-09

### Added
- **Pane CHAT.** Panel sekarang punya dua tab: `AUTO` (solve seperti biasa)
  dan `CHAT` untuk bertanya ke model soal yang sedang tampil. Chat membawa
  konteks pertanyaan, daftar opsi, dan screenshot (panel di-mask dulu), lalu
  menampilkan balasan dalam transkrip yang bisa di-scroll dengan tombol
  `clear`. Enter mengirim, Shift+Enter menambah baris.

### Changed
- **Panel dirombak** jadi black retro-modern: gradient hitam hangat, garis
  aksen amber, glow halus di header dan tombol utama, scanline CRT tipis,
  indikator status yang "bernapas", tab bergaya segmented, bubble chat, serta
  input yang tumbuh otomatis. Tata letak, drag, `panelRect`, dan shortcut
  tetap sama supaya masking screenshot dan test harness tidak berubah.
- Settings sekarang menggantikan isi panel (bukan menumpuk di bawah), lalu
  kembali ke tab yang sedang aktif saat ditutup.

## [2.4.3] - 2026-12-09

### Added
- **Opsi jawaban berupa gambar.** Kalau pilihan jawaban bukan teks —
  hanya `<img>` (perangkat, topologi, screenshot) — extension sekarang:
  - mendeteksi kotak opsi yang isinya gambar (label/role/input aktif,
    gambar minimal 40×40, teks pendek) dan memberi label **A, B, C, …**
    sesuai urutan di layar;
  - **memotong (crop) setiap opsi dari screenshot** supaya AI melihat
    gambarnya lebih jelas, lalu mengirimkannya berurutan setelah screenshot;
  - menambahkan blok `IMAGE_OPTIONS` dan aturan “jawab dengan huruf” ke
    prompt, jadi AI membaca **soal + gambar soal + gambar jawaban**;
  - mengklik opsi gambar berdasarkan huruf yang dikembalikan AI, dengan
    verifikasi radio/checkbox dan commit `focusout` seperti opsi teks;
  - menampilkan jawaban di panel sebagai `B. <alt text>` bila ada.

### Fixed
- Gambar opsi tidak lagi dikirim dua kali: kalau crop berhasil, gambar
  opsi dikeluarkan dari daftar gambar soal; kalau screenshot gagal, URL
  gambar opsi tetap dipakai sebagai cadangan.

## [2.4.2] - 2026-12-09

### Changed
- **Interception layer rewritten as an original implementation.** The
  launcher (`/adl/content/launch/`) tap now uses a `WeakMap` for request
  URLs, a single `load` listener per XHR and a promise chain for `fetch`,
  so it no longer shares even the boilerplate structure of comparable
  extensions. The internal window-message channel was renamed from
  `netacad-solver-interceptor` to `solve-anything-launch`.
- **Branding cleanup.** Removed leftover project-name references from
  source headers, debug output and the changelog intro. Header comments
  now describe this project only; no third-party code is bundled.

### Added
- **Documentation site** (`docs/`) published with GitHub Pages, with
  structured data, `robots.txt` and `sitemap.xml` so search engines can
  index *“Solve Anything for NetAcad”*.
- **FAQ and independent-implementation notes** in the README.

## [2.4.1] - 2026-12-07

### Fixed
- **Choose two/three/four masih “harus diklik dulu soalnya”.** Sebagian
  komponen NetAcad hanya bereaksi pada urutan event pointer yang lengkap
  (`pointerdown` → `mouseup` → `click`) dan mengabaikan `click()` sintetis
  biasa, serta baru menyimpan pilihan setelah fokus keluar dari opsi.
  Sekarang:
  - setiap opsi diklik dengan **urutan pointer lengkap** (pointerover,
    pointerdown, mouseup, click) plus `input`/`change`;
  - setelah memilih, fokus dipindah keluar dari opsi (`blur` +
    `focusout`) supaya komponen menyimpan jawabannya;
  - sebelum **Submit**, soal di-prime ulang (klik judul soal) agar
    pilihan yang sudah dipilih benar-benar terkirim;
  - kalau komponen tetap menolak, input asli di-set langsung sebagai
    upaya terakhir.

## [2.4.0] - 2026-12-07

### Added
- **Kuis Checkpoint / dropdown “Please select an option”.** Dropdown
  kustom di halaman biasa (tanpa shadow DOM komponen NetAcad) sekarang:
  - dideteksi dari trigger yang menampilkan teks placeholder
    “Please select an option” (button, `role="button"`, `aria-expanded`,
    atau kelas `dropdown`/`select`);
  - daftar pilihannya **dibuka dulu** untuk dibaca — karena opsi baru
    dirender setelah trigger diklik — lalu ditutup lagi, dan teks opsi
    asli dimasukkan ke prompt AI;
  - saat menjawab, trigger diklik, opsi dicari di menu yang terbuka, lalu
    diklik; kalau tampilan masih placeholder, dicoba sekali lagi.
- **Panel bisa digeser (drag)** lewat header, dan posisinya diingat.
  Posisi awal diturunkan ke 72 px supaya header dan nomor soal
  (Q1, Q2, …) tidak tertutup.

### Changed
- Deteksi tipe soal: kalau tidak ada komponen shadow DOM, extension
  mencari dropdown/input langsung di halaman (Checkpoint).
- Label dropdown tidak lagi memuat teks placeholder, dan placeholder
  tidak dianggap sebagai jawaban yang sudah terpilih.

## [2.3.1] - 2026-12-07

### Fixed
- **Soal multi-jawaban (choose two/three/four) + auto submit berhenti
  bekerja.** Komponen NetAcad mengganti elemen opsi setiap kali satu
  jawaban diklik, jadi opsi yang sudah di-cache jadi "lepas" dan klik
  berikutnya tidak menghasilkan apa-apa. Sekarang:
  - elemen opsi dicari ulang setiap kali akan diklik;
  - klik diulang setelah soal di-prime ulang;
  - ada pass terakhir yang menekan input aslinya (`control.click()` +
    event `input`/`change`) untuk jawaban yang masih belum tercentang.
- **Submit tidak ikut tertekan.** Tombol Submit bisa masih `disabled`
  sesaat setelah jawaban terakhir dipilih. Sekarang extension menunggu
  Submit aktif (maks 3,5 detik) lalu mengkliknya, dan mencoba klik ulang
  kalau klik pertama tertelan oleh re-render komponen.
- **Soal nomor 1 lama / tidak terdeteksi.** Komponen kuis dimuat
  terlambat di dalam iframe. Sekarang extension menunggu komponen soal
  benar-benar muncul (maks 9 detik) sebelum membaca halaman, dan tetap
  menemukan soal walaupun titik tengah layar tertutup panel atau header
  lengket.

## [2.3.0] - 2026-12-07

### Added
- **Kuis dropdown per baris** (format seperti “26.8.4 Transport Layer
  Quiz”: tiap pernyataan punya dropdown TCP/UDP). Sekarang extension:
  - mendeteksi semua dropdown dalam satu soal, baik `<select>` native
    maupun komponen kustom (`role="combobox"`, `aria-haspopup="listbox"`,
    trigger `dropdown`/`select`);
  - mengumpulkan **semua baris** walaupun setiap baris dirender sebagai
    komponen sendiri (`visibleQuestionHosts`), bukan cuma baris yang
    berada di tengah layar;
  - memberi label tiap dropdown dari teks pernyataan di barisnya, plus
    daftar opsi dan nilai yang sedang tampil di prompt, sehingga AI tahu
    pernyataan mana yang harus diisi apa;
  - memilih opsi native lewat `select.value`, dan untuk dropdown kustom
    membuka menu lalu mengklik opsinya.
- Status isian menghitung semua baris: `N/N isian diisi`.

### Changed
- **Auto submit dicoba sebelum auto lanjut.** Di kuis yang Submit-nya per
  soal, jawaban dikirim dulu; kalau tidak ada Submit baru pakai
  Next/Continue.

## [2.2.0] — 2026-12-07

### Added
- **Auto submit.** Opsi baru di SETTINGS: *auto submit lalu lanjut soal
  baru*. Setelah satu soal dijawab, extension menekan **Submit/Finish**,
  menekan tombol konfirmasi di dialog kalau muncul, menunggu soal baru
  tampil, lalu langsung mengerjakannya lagi. Berhenti kalau tidak ada
  soal baru / tombol submit mati.
- Urutan kerja: `auto lanjut` (Next/Continue) dicoba dulu; kalau tidak ada
  Next, baru `auto submit` dipakai.

### Fixed
- **Flicker saat solve.** Panel tidak lagi disembunyikan waktu mengambil
  screenshot. Panel tetap terlihat dan areanya dicat hitam di dalam gambar
  sebelum dikirim ke AI (`panelRect` + canvas mask). Halaman/panel tidak
  berkedip lagi.
- **Multi-jawaban harus diklik soalnya dulu.** Sebelum mengklik opsi,
  extension sekarang memfokuskan komponen soal dan mengklik teks soal
  (stem) — meniru kebiasaan NetAcad yang baru menerima klik opsi setelah
  soalnya disentuh. Opsi yang diklik tetap diverifikasi `checked` /
  `aria-checked`.

## [2.1.1] — 2026-12-06

### Fixed
- **Panel hilang setelah menekan `S`.** Pesan ke background worker
  sekarang punya timeout (screenshot 8 detik, AI 180 detik), `solve()`
  selalu mengembalikan visibilitas panel di `finally`, dan `setCapturing`
  punya watchdog 10 detik. Panel tidak mungkin tertinggal
  `visibility: hidden`.
- **Multi-jawaban tidak benar-benar tercentang.** Klik sekarang mengenai
  **label** opsi dulu (itu yang didengar komponen NetAcad), lalu input
  sebagai cadangan, lalu urutan pointer event. Setelah setiap klik state
  dicek ulang (`checked` / `aria-checked`), dengan satu kali retry.
  Opsi yang sudah terpilih tidak pernah di-toggle ulang menjadi mati.
- **Status klik menipu.** Status sekarang dihitung dari state yang benar-
  benar terpilih (`N jawaban dipilih`), bukan dari “click berhasil
  dipanggil”.
- **Jawaban multi tidak bernomor.** Daftar jawaban sekarang tampil
  `1.`, `2.`, `3.` per opsi (juga untuk pasangan matching).
- **Shortcut `A` dari dalam iframe** sekarang ikut diteruskan ke frame
  atas (sebelumnya hanya `S` dan `Alt+S`).

## [2.1.0] — 2026-12-06

### Added
- **Baca gambar soal.** Screenshot tab tetap dikirim, dan sekarang gambar
  di dalam soal (diagram, topologi, exhibit) juga diambil dari `<img>`,
  diunduh lewat background, lalu dikirim ke model (maks. 4 gambar,
  ≤2,5 MB per gambar). Gemini menerima `inline_data`, provider
  OpenAI-compatible menerima `image_url`.
- **Multi-jawaban.** Tipe `MULTI-SELECT-VIEW` dideteksi terpisah; prompt
  meminta AI memilih **semua** opsi benar, dan semua checkbox diklik.
- **Fill-in-the-blank & dropdown.** Tipe `FILL-IN-THE-BLANK-VIEW` /
  `FITB-VIEW` / `DROPDOWN-VIEW` sekarang punya prompt dan alur sendiri:
  AI mengembalikan `{"fill":[...]}` per kolom, lalu extension mengisi
  `input`/`textarea`/`select`/`contenteditable` + memicu event
  `input`/`change`.
- **Soal sambung-menyambung (auto lanjut).** Opsi *auto lanjut* di
  SETTINGS: setelah satu soal selesai, extension klik Next/Continue dan
  menjawab soal berikutnya sampai tidak ada tombol Next. Tidak pernah
  menekan Submit/Finish.
- **Jawab semua soal di satu halaman.** Tombol **ALL** (shortcut `A`)
  memindai semua komponen soal di halaman, scroll ke tiap soal, dan
  menjawab satu per satu.
- **Matching lebih luas.** Deteksi tipe sekarang menerima semua tag yang
  mengandung `MATCHING` (termasuk varian drag-and-drop), bukan hanya dua
  tag lama.

### Changed
- **Nama extension:** `MeowCad Solver AI` → **Solve Anything**.
- **Deskripsi baru:** "AI quiz assistant: reads text and images, answers
  single/multi-select, matching, and fill-in-the-blank, and can continue
  through questions automatically."
- **Icon baru:** ubin putih rounded dengan tanda centang hitam, dibuat
  ulang untuk 16/32/48/128 px.
- Brand panel: `NETACAD / AI` → `SOLVE / ANYTHING`.
- Tombol panel: `SOLVE` (`S`), `ALL` (`A`), `SETTINGS`.
- Prompt diperluas untuk multi-select, fill-in, dan menyebut gambar
  lampiran.

## [2.0.1] — 2026-12-06

### Changed
- **Panel dipindah ke atas tengah** (`top: 14px; left: 50%`) dengan lebar
  maksimal 560px, supaya tidak lagi menutupi tombol *Submit* di kiri
  bawah. Muncul dengan animasi *drop* halus.
- **Isi panel sekarang menampilkan jawaban**, bukan log teknis. Kotak
  `JAWABAN` menampilkan opsi yang dipilih AI (atau pasangan
  `kategori → opsi` untuk soal matching), dan tetap terlihat setelah
  auto-klik selesai.
- Status singkat (mis. `membaca halaman`, `thinking`, `3 jawaban diklik`)
  dan timer detik dipindah ke baris header, di samping judul.
- Log debug tidak lagi tampil di panel; hanya aktif lewat
  `window.NC_DEBUG = true` (console).

### Added
- **`NC.ui.setAnswer()`** — API untuk mengisi kotak jawaban; mendukung
  string maupun array baris.
- Placeholder kotak jawaban saat kosong (`belum ada jawaban — tekan SOLVE`).

## [2.0.0] — 2026-12-06

Rilis ini adalah hasil debugging langsung di kuis NetAcad asli
("Checkpoint Exam: Configure Cisco Devices"). Fokusnya: scraping DOM
yang benar, klik jawaban yang benar-benar bekerja, dan dukungan tipe
soal matching.

### Added
- **Dukungan soal matching** (`OBJECT-MATCHING-VIEW` / `MATCHING-VIEW`):
  scrape daftar *category* dan *option*, kirim prompt khusus, lalu klik
  kategori diikuti opsinya.
- **Deteksi tipe soal** (`mcq` / `matching` / `unknown`) dengan prompt
  yang berbeda per tipe.
- **`settleQuestion()`** — menunggu transisi slide selesai supaya hanya
  satu soal yang dibaca saat dua soal sempat tampil bersamaan.
- **Pemilihan soal aktif** berbasis `elementFromPoint` dari beberapa titik
  viewport, lalu menelusuri ke atas (lintas shadow root & iframe) sampai
  menemukan host soal. Soal yang tersembunyi di belakang slide aktif
  tidak ikut ter-scrape.
- **`deepElementFromPoint()`** — menembus shadow root bertingkat **dan**
  iframe same-origin untuk menemukan elemen teratas yang sebenarnya.
- **Relay shortcut dari iframe** (`keys.js`): `S` dan `Alt+S` tetap
  bekerja walau fokus berada di dalam iframe kuis.
- **Fallback seluruh halaman** kalau tidak ada komponen soal yang
  terdeteksi (layout NetAcad berubah / halaman lain).
- **Overlay disembunyikan saat screenshot** (`setCapturing`) supaya
  panel tidak ikut terfoto dan mengganggu AI vision.

### Fixed
- **Scraping kena noise UI.** Dulu teks navigasi, toolbar, dan instruksi
  ("Submit", "Skip All", "EN", "Q1", "Start") ikut terkirim. Sekarang
  scraping dibatasi ke komponen soal saja.
- **Teks opsi ketambahan penanda screen reader.** `"a command 1 of 4"`
  sekarang menjadi `"a command"` karena `span.screenReader-position-text`
  dan elemen `aria-hidden` dibuang lewat `cleanText`.
- **Klik radio/checkbox tidak jalan.** Input NetAcad adalah *sibling*
  dari `<label>` (bukan child). Sekarang input dicari lewat
  `label.htmlFor` + `getRootNode().getElementById(...)`, dengan fallback
  ke `input` di dalam item terdekat.
- **Kandidat jawaban dobel/aneh.** `cleanText` menormalkan spasi,
  membuang ikon Material (`material-icon`), style/script, dan teks
  tersembunyi; kandidat yang mengandung kandidat lain dilewati.
- **Soal lama masih terbaca setelah pindah soal.** Slide lama yang
  masih ada di DOM (tapi tertutup) sekarang difilter dengan deteksi
  soal aktif lewat `elementFromPoint`, bukan sekadar cek visibilitas.
- **Opsi di bawah lipatan layar terlewat.** Dulu opsi difilter dengan
  pengecekan "elemen teratas di titik tengahnya"; opsi yang berada di
  luar viewport jadi ikut terbuang. Sekarang kandidat diambil dari
  seluruh shadow root soal aktif (cukup `getClientRects`), sehingga
  semua opsi tetap terbaca.
- **Deteksi host soal salah sasaran.** `div` internal yang juga memakai
  class `is-question` sempat dianggap host soal; sekarang hanya elemen
  yang benar-benar punya `shadowRoot` yang diterima.
- **`innerText` mengembalikan `textContent` untuk elemen tak ter-render.**
  Ditambahkan filter visibilitas eksplisit sebelum teks dipakai.
- **Traversal shadow DOM menembus UI sendiri / ikon.** Host overlay
  (`#nc-ai-host`), `MATERIAL-ICON`, `SVG`, dan host `aria-hidden="true"`
  sekarang dilewati.
- **CSS/ligature ikon bocor ke teks soal.** Selector `material-icon`
  ditambahkan ke daftar junk.

### Changed
- Versi dinaikkan dari `0.1.0` ke `2.0.0`.
- Prompt AI dirapikan: aturan "salin teks opsi persis", dukungan
  multi-jawaban, True/False, dan format `pairs` untuk matching.
- Log panel menampilkan jumlah soal/opsi atau kategori/opsi yang
  berhasil dibaca.

## [0.1.0] — 2026-12-05

### Added
- Rilis awal AI solver: screenshot tab + scrape teks (iframe & shadow
  DOM) → provider AI → auto-klik jawaban.
- Provider: Gemini, OpenRouter, FreeLLM API, OpenCode, Custom
  (OpenAI-compatible).
- UI hitam-putih minimalis dengan animasi *thinking*.
- Shortcut `S` (solve) dan `Alt+S` (sembunyikan/tampilkan UI).
- Answer-key solver lama tetap aktif (`content.js`, `intercept.js`,
  `catcher.js`).
