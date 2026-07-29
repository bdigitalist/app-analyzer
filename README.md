# App Analyzer

Web sitelerini ve SaaS uygulamalarını erişilebilirlik, güvenlik, performans ve HTML kalitesi açısından denetleyen açık kaynak analiz aracı. Playwright ile gerçek bir tarayıcı üzerinden sayfa sayfa tarama yapar; her sayfaya ait bulguları uluslararası standartlara göre skorlar, HTML rapor, ekran görüntüsü ve video kaydı üretir.

Giriş gerektiren uygulamaları (e-posta/şifre ile oturum açarak) denetleyebildiği gibi, herhangi bir açık web sitesini de kimlik doğrulaması olmadan analiz edebilir.

**Demo:** [bud.bdigital.ist](https://bud.bdigital.ist)

---

## Mimari Genel Bakis

```mermaid
flowchart TD
    UI["Tek Sayfa Arayuzu"] -->|URL + yapilandirma| API["Next.js API Katmani"]
    API --> Discover["Sayfa Kesfetme<br/>(Link Crawler)"]
    API --> RunEngine["Denetim Motoru"]
    API --> VideoEngine["Video Motoru"]

    Discover -->|rota listesi| RunEngine
    Discover -->|rota listesi| VideoEngine

    RunEngine --> Playwright["Playwright Chromium"]
    VideoEngine --> Playwright

    Playwright --> DOMChecks["HTML / WCAG<br/>Yapisal Kontrol"]
    Playwright --> AxeScan["axe-core<br/>WCAG 2.x Tarama"]
    Playwright --> SecurityChecks["OWASP<br/>HTTP Baslik Analizi"]
    Playwright --> PerfChecks["Web Vitals<br/>FCP / TTFB / DOM"]
    Playwright --> Screenshots["Ekran Goruntusu"]

    DOMChecks --> ScoreEngine["Skor Motoru<br/>ISO 25010 Esleme"]
    AxeScan --> ScoreEngine
    SecurityChecks --> ScoreEngine
    PerfChecks --> ScoreEngine

    ScoreEngine --> Report["HTML Rapor"]
    Screenshots --> Report
    VideoEngine --> VideoFile["Video Kaydi"]
```

---

## Denetim Akisi

Bir URL'nin sisteme girisinden rapor olusumuna kadar gecen adimlar:

1. Kullanici hedef URL'yi ve mod secimini (uygulama/acik site) girer
2. **Sayfa kesfetme:** Playwright baslatilir, hedef siteye gidilir (gerekirse oturum acilir), BFS tabanli link crawler ile erisilebilir sayfalar bulunur
3. **Rota onaylama:** Bulunan rotalar kullaniciya sunulur; istenmeyen sayfalar cikarilabilir
4. Her sayfa icin sirayla:
   - Sayfa yuklenir, DOM stabilizasyonu beklenir
   - **axe-core taramasi** calistirilir (WCAG 2.x A/AA kurallari)
   - **HTTP yonit basiklari** incelenir (HSTS, CSP, X-Frame-Options vb.)
   - **Performans metrikleri** toplanir (Navigation Timing API)
   - **HTML yapisal kontroller** yapilir (baslik, dil, meta, form etiketi)
   - Tam sayfa ve above-fold **ekran goruntusu** alinir
5. **Skor hesaplama:** Tum bulgular agirlikli formule gore 0-100 arasi skora donusturulur; ISO/IEC 25010 kalite karakteristiklerine eslenir
6. **Rapor uretimi:** Sayfa bazli bulgular, kriter sonuclari ve genel saglik skoru iceren HTML rapor olusturulur

Video modunda 4. adimda analiz yerine akici kaydirmali ekran videosu kaydedilir.

---

## Denetim Standartlari

### WCAG 2.2 Level A/AA

Deque axe-core motoru ile otomatik WCAG 2.x A/AA kural taramasi. Ek olarak DOM yapisi uzerinden dil tanimi, baslik hiyerarsisi, gorsel alt metni ve form etiketi gibi yapisal erisilebirlik kontrolleri.

**Yontem:** axe-core + DOM yapisal kontroller
**Referans:** W3C Recommendation — Web Content Accessibility Guidelines 2.2

### OWASP Secure Headers / ASVS

HTTP yanit basliklarinin incelenmesi: Strict-Transport-Security, X-Content-Type-Options, X-Frame-Options, Content-Security-Policy, Referrer-Policy varlik ve deger kontrolu.

**Yontem:** HTTP yanit basligi analizi
**Referans:** OWASP Secure Headers Project, ASVS V14 Configuration

### Web Vitals

Navigation Timing ve Paint Timing API'leri uzerinden FCP (First Contentful Paint), TTFB (Time to First Byte) ve DOM boyutu sinyalleri. Sonuclar web.dev esiklerine gore degerlendirilir.

**Yontem:** Navigation Timing & Paint Timing API
**Referans:** web.dev / Chrome UX Report esikleri

### HTML Living Standard

Belge basligi, dil tanimi, viewport meta, karakter seti ve diger temel HTML meta verilerinin dogrulanmasi.

**Yontem:** DOM / meta belge kalitesi kontrolleri
**Referans:** WHATWG HTML — Document Metadata & Outlining

### ISO/IEC 25010

Tum denetim bulgulari ISO/IEC 25010 yazilim kalite modeline (SQuaRE) gore performans verimliligi, guvenlik, erisilebilirlik ve kullanilabilirlik karakteristiklerine eslenir.

**Referans:** ISO/IEC 25010 — Systems and Software Quality Requirements and Evaluation

---

## Neden App Analyzer?

| Ozellik | App Analyzer | Lighthouse | WAVE | axe DevTools |
|---------|:---:|:---:|:---:|:---:|
| Oturum acarak uygulama denetimi | + | - | - | - |
| Coklu sayfa otomatik tarama | + | - | - | - |
| axe-core WCAG taramasi | + | + | + | + |
| OWASP guvenlik basliklari | + | Kismi | - | - |
| Video kaydi | + | - | - | - |
| Sayfa basi ekran goruntusu | + | + | - | - |
| Agirlikli saglik skoru | + | + | - | - |
| Self-hosted / acik kaynak | + | + | + | - |
| Tek komutla Docker deploy | + | - | - | - |

Temel fark: App Analyzer kimlik dogrulamasi gerektiren SaaS uygulamalarinda otomatik oturum acarak coklu sayfa denetimi yapabilir. Diger araclar genellikle tek sayfa ve acik erisimli sitelerle sinirlidir.

---

## Uretilen Ciktilar

| Cikti | Aciklama |
|-------|----------|
| **Saglik Skoru** | 0-100 arasi agirlikli genel puan. 90+ Saglam, 70-89 Iyilestirilebilir, 40-69 Dikkat Gerektirir, <40 Oncelikli Iyilestirme. |
| **Sayfa Bazli Bulgular** | Her sayfa icin Kritik / Oneri / Uygun olarak siniflandirilmis detayli bulgular. |
| **Ekran Goruntusu** | Her sayfa icin tam sayfa ve above-fold ekran goruntuleri. |
| **Video Kaydi** | Masaustu (1440x900) veya mobil (390x844) viewport'unda tum sayfalarin akici kaydirmali video kaydi. |
| **HTML Rapor** | Standart bazli kriter sonuclari, gozlemler ve kabul gerekcelerini iceren detayli denetim raporu. |

---

## Proje Yapisi

```
src/
  app/                        # Next.js sayfa ve API route'lari
    api/
      discover/               # Sayfa kesfetme endpoint'i
      runs/                   # Denetim/video kosu yonetimi
      live/                   # Canli onizleme stream
      catalog/                # Rota katalogu
  components/
    analyzer/                 # Tek sayfa analiz arayuzu (React)
  lib/
    analyzer/
      discover.ts             # BFS link crawler
      run.ts                  # Denetim motoru (sayfa basi analiz dongusu)
      video-run.ts            # Video kayit motoru
      standards.ts            # Standart kriter degerlendirmesi
      checks.ts               # DOM bulgu toplayicilari
      axe-scan.ts             # axe-core WCAG taramasi
      health-score.ts         # Agirlikli skor hesaplama
      methodology.ts          # Standart cerceve tanimlari
      report-html.ts          # HTML rapor uretici
      request-security.ts     # Rate limit, SSRF koruma, girdi dogrulama
      live-preview.ts         # Gercek zamanli onizleme yakalama
      cleanup.ts              # Gecici veri temizligi (public mod)
      store.ts                # Dosya tabanli kosu veri deposu
public/                       # Statik dosyalar (logo, ikonlar)
```

---

## Kullanilan Teknolojiler

| Teknoloji | Gorev |
|-----------|-------|
| **Next.js 16** | API route'lari ve React arayuzu icin full-stack framework. Standalone output ile Docker uyumlu. |
| **React 19** | Tek sayfa analiz arayuzu. |
| **TypeScript** | Tip guvenligi; tum analiz motoru ve API katmani typed. |
| **Playwright** | Gercek Chromium tarayicisi uzerinden sayfa yukleme, DOM erisimi, ekran goruntusu ve video kaydi. |
| **axe-core** | Deque tarafindan gelistirilen WCAG 2.x A/AA otomatik erisilebirlik tarama motoru. |
| **Framer Motion** | Arayuz animasyonlari ve modal gecisleri. |
| **Tailwind CSS** | Utility-first CSS framework. |

---

## Tasarim Kararlari

**Modular analiz motoru:** Her denetim katmani (axe taramasi, guvenlik basliklari, performans, HTML kontrolleri) bagimsiz moduldur. Yeni bir standart eklemek icin mevcut modullere dokunmadan yeni bir kontrol fonksiyonu yazmak yeterlidir.

**Dosya tabanli depolama:** Veritabani bagimliligi yok. Her kosu `data/projects/<site>/<timestamp>/` altinda JSON ve asset olarak saklanir. Bu yaklasim kurulumu basitlestirir ve tek komutla yedekleme/tasima imkani verir.

**Ayrik skor hesaplama:** Bulgular once ham severity (pass/warn/fail) olarak toplanir, ardindan agirlikli formul ile 0-100 arasi skora donusturulur. Agirliklar kritik bulgularin skoru dusurme etkisini artirarak az sayida pass ile skoru suni olarak yukseltmeyi onler.

**Canli onizleme:** Analiz sirasinda Playwright sayfasinin goruntuleri periyodik olarak base64 frame'e donusturulur ve SSE ile istemciye aktarilir. Kullanici analiz ilerlemesini gercek zamanli izleyebilir.

---

## Hizli Baslangic

```bash
npm install
npx playwright install chromium
npm run dev
```

Tarayicida [http://localhost:3000](http://localhost:3000) adresini ac.

---

## Docker ile Calistirma

```bash
docker compose up -d --build
docker compose logs -f app-analyzer
```

Uygulama [http://localhost:3100](http://localhost:3100) adresinde calisir.

---

## Ortam Degiskenleri

| Degisken | Varsayilan | Aciklama |
|----------|-----------|----------|
| `APP_MODE` | `local` | `local`: gecmis gorunur. `public`: gecmis gizli, otomatik temizlik aktif. |

---

## Yol Haritasi

- [ ] PDF rapor disa aktarim
- [ ] JSON cikti formati
- [ ] CI/CD entegrasyonu (CLI modu, exit code ile basarisizlik bildirimi)
- [ ] Zamanlanmis periyodik denetim
- [ ] Coklu tarayici destegi (Firefox, WebKit)
- [ ] Lighthouse skor karsilastirmasi
- [ ] Webhook bildirimleri

---

## Katki

Katkilara acigiz. Hata bildirimi, ozellik onerisi veya kod katkisi icin GitHub Issues kullanabilirsiniz.

1. Repoyu fork edin
2. Ozellik dalinda calisin (`git checkout -b feature/yeni-ozellik`)
3. Degisikliklerinizi commit edin
4. Pull request acin

---

## Surumleme

Bu proje [Semantic Versioning](https://semver.org/) kullanir.

---

## Lisans

MIT — [Bdigital.ist](https://bdigital.ist)
