# Solve Anything v2.4.1

Asisten kuis AI: selain answer-key lama, sekarang bisa
**screenshot + gambar soal + scrape teks halaman → kirim ke AI → auto-jawab**.
Mendukung pilihan ganda, multi-jawaban, matching, fill-in-the-blank,
**kuis dropdown per baris** (pernyataan + pilihan TCP/UDP), **dropdown
Checkpoint “Please select an option”**, menjawab semua soal di satu halaman,
auto lanjut ke soal berikutnya, dan **auto submit** untuk mengerjakan soal
demi soal sampai habis. Panel hitam-putih minimalis dengan animasi
*thinking*, bisa digeser supaya tidak menutupi nomor soal. Riwayat
perubahan ada di [`CHANGELOG.md`](./CHANGELOG.md).

## Pasang
1. Buka `chrome://extensions` (di Brave: `brave://extensions`)
2. Nyalakan **Developer mode**
3. **Load unpacked** → pilih `C:\Users\LENOVO\netacad-solver-ai`
4. Buka/pin extension, lalu buka kuis NetAcad

> Jangan menaruh folder/file berawalan `_` di dalam folder extension —
> Chrome/Brave menolaknya dengan error *"Filenames starting with "_" are
> reserved"*. Folder harness `_test` sudah dipindah ke
> `C:\Users\LENOVO\netacad-solver-ai-test`.

## Shortcut
| Tombol | Fungsi |
|---|---|
| `S` | Solve soal yang sedang tampil (juga jalan saat fokus di dalam iframe kuis) |
| `A` | Jawab **semua** soal yang ada di halaman |
| `Alt + S` | Sembunyikan / tampilkan UI |
| Klik **SETTINGS** | Atur provider, model, base URL, API key, auto-lanjut, dan auto-submit |

## Provider
Pilih preset di panel **SETTINGS**:

| Preset | Tipe | Default model / base URL |
|---|---|---|
| **Gemini** | native Google API | `gemini-2.5-flash` |
| **OpenRouter** | OpenAI-compatible | `google/gemini-2.5-flash`, `https://openrouter.ai/api/v1` |
| **FreeLLM API** | OpenAI-compatible | base URL `https://freellmapi.com/v1` (isi sendiri) |
| **OpenCode** | OpenAI-compatible | base URL `https://opencode.ai/zen/v1` (isi sendiri) |
| **Custom** | OpenAI-compatible | mis. `http://localhost:11434/v1` |

Isi **API key** lalu **SAVE**. Untuk provider yang endpoint-nya beda,
pilih **Custom** dan tempel base URL yang benar (harus mendukung
`POST {base}/chat/completions`).

## Alur solve
1. Tekan `S` (satu soal) atau `A` (semua soal di halaman).
2. Content script mencari soal aktif (menembus iframe & shadow DOM),
   lalu scrape teks, opsi/kategori, isian, **dan gambar** (diagram/exhibit).
3. Screenshot tab diambil tanpa menyembunyikan panel; area panel dicat
   hitam di dalam gambar supaya tidak ikut terkirim ke AI (tidak ada
   flicker).
4. Prompt + screenshot + gambar soal dikirim ke provider.
5. AI balas JSON:
   ```json
   {"answers":[{"question":"...","select":["teks opsi persis","opsi kedua"]}]}
   ```
   Untuk matching:
   ```json
   {"pairs":[{"category":"...","option":"..."}]}
   ```
   Untuk isian/dropdown:
   ```json
   {"answers":[{"question":"...","fill":["jawaban 1","jawaban 2"]}]}
   ```
6. Extension menjawab otomatis:
   - pilihan ganda: klik radio;
   - multi-jawaban: klik **semua** checkbox yang benar dengan urutan
     pointer lengkap (bukan `click()` biasa), lalu fokus dipindah keluar
     dari opsi supaya komponen menyimpan jawabannya — jadi tidak perlu
     mengklik soalnya dulu;
   - matching: klik kategori lalu opsinya;
   - isian/dropdown: isi kolom teks atau pilih opsi dropdown.
7. Kalau **auto lanjut** aktif, setelah selesai extension klik
   Next/Continue dan mengulang untuk soal berikutnya (berhenti kalau tidak
   ada tombol Next).
8. Kalau **auto submit** aktif dan tidak ada Next, extension menekan
   Submit/Finish, menekan konfirmasi dialog kalau muncul, menunggu soal
   baru, lalu mengerjakannya lagi.

## Batasan v2.4
- Paling akurat untuk **pilihan ganda / multi-jawaban**, **matching**,
  **fill-in-the-blank**, dan **kuis dropdown per baris** (pernyataan +
  pilihan).
- Drag-and-drop yang benar-benar memakai gesture (bukan klik pasangan)
  masih bergantung pada komponen NetAcad; kalau tombolnya tidak merespons
  klik, gunakan answer-key solver lama sebagai cadangan.
- Kalau AI balas teks opsi yang tidak ada di halaman, jawaban itu dilewati
  dan dihitung sebagai `tidak ketemu` di status panel.
- Auto submit **benar-benar menekan Submit** (termasuk konfirmasi). Pakai
  hanya kalau kamu memang mau mengirim jawaban otomatis.
- Auto lanjut saja tidak pernah menekan Submit; Submit hanya lewat opsi
  auto submit.

## Permission
- `<all_urls>` — supaya `captureVisibleTab` jalan dan bisa `fetch` ke
  endpoint AI apa pun.
- `tabs`, `activeTab`, `storage`, `webRequest`.

## Troubleshooting
- **"API key belum diisi"** → buka SETTINGS, isi key, SAVE.
- **screenshot gagal** → pastikan tab NetAcad aktif/fokus.
- **JSON AI tidak valid** → coba model yang lebih kuat atau
  `gemini-2.5-flash`.
- **0 jawaban dipilih** → AI mengembalikan teks yang tidak persis sama
  dengan opsi di halaman; cek kotak jawaban dan ganti model.

## Struktur file
| File | Fungsi |
|---|---|
| `manifest.json` | MV3, daftar content script & permission |
| `background.js` | relay answer-key + screenshot + unduh gambar soal + panggil API AI |
| `ai.js` | scrape teks/opsi/gambar, prompt, parse JSON, jawab & auto-lanjut |
| `ui.js` | panel hitam-putih + animasi thinking + shortcut `S` / `A` |
| `keys.js` | relay `S` / `A` / `Alt+S` dari dalam iframe kuis ke frame atas |
| `content.js` | solver answer-key lama (tetap aktif) |
| `intercept.js`, `catcher.js` | hook XHR/fetch → URL `components.json` |
| `_test/` → `../netacad-solver-ai-test/` | harness lokal untuk uji UI tanpa NetAcad (dipindah **di luar** folder extension karena Chrome menolak folder berawalan `_`) |
| `CHANGELOG.md` | riwayat perubahan tiap versi |

## Privasi
Saat menekan `S`, **teks halaman + screenshot tab** dikirim ke endpoint
AI yang kamu pilih. Jangan solve di halaman yang berisi data sensitif
selain kuis.
