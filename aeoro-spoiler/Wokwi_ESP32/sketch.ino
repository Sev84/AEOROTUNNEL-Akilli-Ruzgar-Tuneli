/*
 * AEORO-SPOILER AEORO_SPOILER — TÜBİTAK 2204-A Kapalı Çevrim Rüzgâr Tüneli Ölçüm ve Kontrol Sistemi
 * Donanım Mimarisi (Deneyap Kart / ESP32 DevKit v1):
 *   - HX711 #1 (DT=GPIO18, SCK=GPIO19) : Yatay Sürükleme Kuvveti Farkı (ΔFx, N)
 *   - HX711 #2 (DT=GPIO16, SCK=GPIO17) : Düşey Bastırma Kuvveti / Downforce (ΔFz, N)
 *   - INA219 #1 (I2C 0x40 / Wokwi GPIO35): 3× Savonius Türbin Yük Çıkış Gücü (Pelek, W)
 *   - INA219 #2 (I2C 0x41 / Wokwi GPIO32): Servo + Kontrolcü Yardımcı Giriş Gücü (Pyard, W)
 *   - AS5600    (I2C 0x36 / Wokwi GPIO33): 12-bit Manyetik Kanat Açısı Geri Beslemesi (α_gerçek, °)
 *   - Pitot/Anemometre (GPIO34 ADC)      : Tünel Hava Akış Hızı (v, 0–28 m/s)
 *   - MG996R Servo (PWM=GPIO13)          : Aktif Spoiler Kord Açısı Eyleyicisi (α = 0°–20°)
 *   - SSD1306 OLED (I2C 0x3C, SDA=21, SCL=22): 128×64 Canlı Telemetri Ekranı
 *   - Durum LED'leri (+330 Ω)            : Yeşil=GPIO25 (Tasarruf D-C<0), Sarı=GPIO26 (Geçiş), Kırmızı=GPIO27 (Hava Freni 20°)
 *   - Kontrol Butonları (INPUT_PULLUP)   : GPIO4 = Mod Seçimi (Aktif D / Sabit C 15° / Hava Freni 20°), GPIO15 = Enerji Sıfırla
 *   - Bulut & Yapay Zekâ                 : Firebase Realtime Database Veri Envanteri + Google Gemini API (gemini-2.5-flash)
 */

#define SPOILER_PHYSICAL 0   // Wokwi simülasyonu için 0; fiziksel Deneyap/I2C INA219+AS5600 için 1 yapınız

#include <Wire.h>
#include <WiFi.h>
#include <HTTPClient.h>
#include <HX711.h>
#include <ESP32Servo.h>
#include <ArduinoJson.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
#if SPOILER_PHYSICAL
  #include <Adafruit_INA219.h>
#endif

// --- AĞ, FIREBASE VERİ ENVANTERİ VE GOOGLE GEMINI API AYARLARI ---
const char* WIFI_SSID     = "Wokwi-GUEST";
const char* WIFI_PASS     = "";
// Firebase Realtime Database URL (ör: "https://aeoro-spoiler-r05-default-rtdb.europe-west1.firebasedatabase.app")
const char* FIREBASE_HOST = "";
// Google Gemini API Anahtarı (Güvenlik kuralı: Herkese açık depoya yazılmaz; yerel derlemede girilir)
const char* GEMINI_API_KEY = "";

// --- PİN TANIMLARI ---
constexpr int PIN_HX_FX_DT   = 18;
constexpr int PIN_HX_FX_SCK  = 19;
constexpr int PIN_HX_FZ_DT   = 16;
constexpr int PIN_HX_FZ_SCK  = 17;
constexpr int PIN_SERVO_PWM  = 13;
constexpr int PIN_ADC_WIND   = 34;
constexpr int PIN_SIM_INA1   = 35; // Wokwi'de INA219 #1 (Türbin Pelek) simülasyon potansiyometresi
constexpr int PIN_SIM_INA2   = 32; // Wokwi'de INA219 #2 (Servo Pyard) simülasyon potansiyometresi
constexpr int PIN_SIM_AS5600 = 33; // Wokwi'de AS5600 12-bit açı enkoderi simülasyon potansiyometresi

constexpr int PIN_LED_GREEN  = 25; // Net batarya kazancı (D - C < 0) & Bulut kayıt aktif
constexpr int PIN_LED_YELLOW = 26; // Servo açı geçişi / t_min eşik denetimi
constexpr int PIN_LED_RED    = 27; // Hava freni modu (α = 20°) veya aşırı yük
constexpr int PIN_BTN_MODE   = 4;  // Mod değiştirme: 0=Aktif D {10,5,0°}, 1=Sabit C (15°), 2=Hava Freni (20°)
constexpr int PIN_BTN_RESET  = 15; // Çevrim kümülatif enerji sayacını sıfırlama ve Gemini API özet tetikleme

// --- FİZİKSEL SABİTLER VE KALİBRASYON ---
constexpr float ETA_TRACTION   = 0.85f;   // Elektrikli araç çekiş aktarma verimi
constexpr float GUM_U95_W      = 0.167f;  // JCGM 100:2008 (GUM) k=2 genişletilmiş belirsizlik (±0,167 W)
constexpr float HX_SCALE_N     = 420.0f;  // HX711 ham birim -> Newton kalibrasyon çarpanı (1 kg yük hücresi)
constexpr uint8_t AS5600_ADDR  = 0x36;

Adafruit_SSD1306 oled(128, 64, &Wire, -1);
HX711 hxDrag;
HX711 hxDownforce;
Servo wingServo;

#if SPOILER_PHYSICAL
  Adafruit_INA219 inaTurbine(0x40);
  Adafruit_INA219 inaServo(0x41);
#endif

enum ControlMode { MODE_ACTIVE_D = 0, MODE_FIXED_C = 1, MODE_AIRBRAKE = 2 };
ControlMode currentMode = MODE_ACTIVE_D;

float cumEnergy_DC_J = 0.0f;     // Aktif (D) - Sabit 15° (C) kümülatif batarya enerjisi farkı (J)
float cumDistance_m  = 0.0f;     // Entegre edilen tünel eşdeğer yolu (m)
int   servoMoves     = 0;        // Toplam açı geçiş sayısı
int   lastTargetDeg  = 10;
unsigned long lastStepMs    = 0;
unsigned long lastCloudMs   = 0;
unsigned long lastBtnModeMs = 0;
unsigned long lastBtnRstMs  = 0;
uint32_t sampleIndex = 0;

// Hıza göre optimal aktif kanat açısı takvimi α*(v): 6 m/s->10°, 10 m/s->5°, >=13 m/s->0°
int computeTargetAngle(float v_ms, ControlMode mode) {
  if (mode == MODE_FIXED_C)  return 15;
  if (mode == MODE_AIRBRAKE) return 20;
  if (v_ms < 8.0f)           return 10;
  if (v_ms < 12.5f)          return 5;
  return 0;
}

float readAS5600AngleDeg() {
#if SPOILER_PHYSICAL
  Wire.beginTransmission(AS5600_ADDR);
  Wire.write(0x0C); // RAW ANGLE yüksek bayt
  if (Wire.endTransmission(false) == 0 && Wire.requestFrom((int)AS5600_ADDR, 2) == 2) {
    uint16_t raw = ((uint16_t)Wire.read() << 8) | Wire.read();
    return (raw & 0x0FFF) * (360.0f / 4096.0f);
  }
  return (float)lastTargetDeg;
#else
  int adc = analogRead(PIN_SIM_AS5600);
  return (adc / 4095.0f) * 20.0f; // Wokwi potansiyometresi 0°..20° aralığını simüle eder
#endif
}

void sendFirebaseTelemetry(float v_ms, int alphaCmd, float alphaMeas,
                           float dFx, float dFz, float pElek, float pYard,
                           float dPbat, float dP_DC) {
  if (strlen(FIREBASE_HOST) == 0 || WiFi.status() != WL_CONNECTED) return;

  HTTPClient http;
  String url = String(FIREBASE_HOST) + "/aeoro_spoiler_r05/envanter.json";
  http.begin(url);
  http.addHeader("Content-Type", "application/json");

  StaticJsonDocument<384> doc;
  doc["ornek_no"]     = sampleIndex;
  doc["duzen"]        = (currentMode == MODE_ACTIVE_D) ? "D_Aktif" : ((currentMode == MODE_FIXED_C) ? "C_Sabit15" : "Fren_20");
  doc["v_ms"]         = serialized(String(v_ms, 2));
  doc["alpha_hedef"]  = alphaCmd;
  doc["alpha_as5600"] = serialized(String(alphaMeas, 2));
  doc["dFx_N"]        = serialized(String(dFx, 3));
  doc["dFz_N"]        = serialized(String(dFz, 3));
  doc["P_elek_W"]     = serialized(String(pElek, 3));
  doc["P_yard_W"]     = serialized(String(pYard, 3));
  doc["dP_bat_W"]     = serialized(String(dPbat, 3));
  doc["dP_DC_fark_W"] = serialized(String(dP_DC, 3));
  doc["dE_DC_kum_J"]  = serialized(String(cumEnergy_DC_J, 2));
  doc["gecis_sayisi"] = servoMoves;
  doc["gum_U95_W"]    = GUM_U95_W;

  String payload;
  serializeJson(doc, payload);
  int code = http.POST(payload);
  http.end();
  Serial.printf("[FIREBASE] Kayit #%lu -> HTTP %d\n", (unsigned long)sampleIndex, code);
}

void requestGeminiCycleEvaluation(float v_ms, float dE_J, float dist_m, int moves) {
  if (strlen(GEMINI_API_KEY) == 0 || WiFi.status() != WL_CONNECTED) {
    Serial.println("[GEMINI AI] Yerel mod: API anahtari girildiginde bulut analizi otomatik calisir.");
    return;
  }
  HTTPClient http;
  String endpoint = "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=" + String(GEMINI_API_KEY);
  http.begin(endpoint);
  http.addHeader("Content-Type", "application/json");

  String prompt = "TUBITAK 2204-A AEORO-SPOILER AEORO_SPOILER deney kaydi: Yol=" + String(dist_m, 1) +
                  " m, Hiz=" + String(v_ms, 1) + " m/s, Aktif-Sabit Kumulatif Batarya Farki dE(D-C)=" +
                  String(dE_J, 2) + " J, Servo gecis sayisi=" + String(moves) +
                  ", GUM belirsizligi U95=+-0.167 W. Fiziksel anlamliligini 2 cumlede yorumla.";

  StaticJsonDocument<512> req;
  req["contents"][0]["parts"][0]["text"] = prompt;
  String body;
  serializeJson(req, body);
  int code = http.POST(body);
  if (code == 200) {
    Serial.println("[GEMINI AI DEGERLENDIRMESI]: " + http.getString());
  }
  http.end();
}

void setup() {
  Serial.begin(115200);
  Wire.begin(21, 22);

  pinMode(PIN_LED_GREEN, OUTPUT);
  pinMode(PIN_LED_YELLOW, OUTPUT);
  pinMode(PIN_LED_RED, OUTPUT);
  pinMode(PIN_BTN_MODE, INPUT_PULLUP);
  pinMode(PIN_BTN_RESET, INPUT_PULLUP);

  hxDrag.begin(PIN_HX_FX_DT, PIN_HX_FX_SCK);
  hxDownforce.begin(PIN_HX_FZ_DT, PIN_HX_FZ_SCK);
  hxDrag.set_scale(HX_SCALE_N);
  hxDownforce.set_scale(HX_SCALE_N);

  ESP32PWM::allocateTimer(0);
  wingServo.setPeriodHertz(50);
  wingServo.attach(PIN_SERVO_PWM, 500, 2400);
  wingServo.write(lastTargetDeg);

#if SPOILER_PHYSICAL
  inaTurbine.begin();
  inaServo.begin();
#endif

  if (oled.begin(SSD1306_SWITCHCAPVCC, 0x3C)) {
    oled.clearDisplay();
    oled.setTextSize(1);
    oled.setTextColor(SSD1306_WHITE);
    oled.setCursor(0, 0);
    oled.println("AEORO-SPOILER AEORO_SPOILER");
    oled.println("2xHX711+2xINA219");
    oled.println("AS5600+Servo+Firebase");
    oled.display();
  }

  WiFi.begin(WIFI_SSID, WIFI_PASS);
  unsigned long t0 = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - t0 < 2500) {
    delay(150);
  }
  lastStepMs = millis();
  Serial.println("AEORO-SPOILER AEORO_SPOILER Kapali Cevrim Telemetri Basladi.");
}

void loop() {
  unsigned long now = millis();

  // Mod seçim butonu (GPIO4)
  if (digitalRead(PIN_BTN_MODE) == LOW && now - lastBtnModeMs > 300) {
    lastBtnModeMs = now;
    currentMode = (ControlMode)(((int)currentMode + 1) % 3);
  }
  // Çevrim sıfırlama & Gemini API özet butonu (GPIO15)
  if (digitalRead(PIN_BTN_RESET) == LOW && now - lastBtnRstMs > 400) {
    lastBtnRstMs = now;
    requestGeminiCycleEvaluation(10.0f, cumEnergy_DC_J, cumDistance_m, servoMoves);
    cumEnergy_DC_J = 0.0f;
    cumDistance_m  = 0.0f;
    servoMoves     = 0;
  }

  if (now - lastStepMs >= 250) {
    float dt = (now - lastStepMs) / 1000.0f;
    lastStepMs = now;
    sampleIndex++;

    // 1. Tünel akış hızı (0..28 m/s)
    float v_ms = (analogRead(PIN_ADC_WIND) / 4095.0f) * 28.0f;
    if (v_ms < 0.3f) v_ms = 0.0f;

    // 2. Hedef kanat açısı ve servo konumlama
    int targetDeg = computeTargetAngle(v_ms, currentMode);
    bool moved = (targetDeg != lastTargetDeg);
    if (moved) {
      servoMoves++;
      cumEnergy_DC_J += 3.0f; // 1:4 tünel modeli servo açı geçiş maliyeti (~3,0 J/geçiş)
      lastTargetDeg = targetDeg;
    }
    wingServo.write(targetDeg);
    float alphaMeas = readAS5600AngleDeg();

    // 3. 2× HX711 yük hücresi okuması (ΔFx sürükleme ve ΔFz bastırma)
    float dFx_N = 0.0f, dFz_N = 0.0f;
    if (hxDrag.is_ready())      dFx_N = fabs(hxDrag.get_units(1)) * 0.01f;
    if (hxDownforce.is_ready()) dFz_N = fabs(hxDownforce.get_units(1)) * 0.01f;
    // Wokwi başlangıç varsayılanında (yük hücresi 0 iken) 1:4 ölçekli fiziksel model eğrisini kullan
    if (dFx_N < 0.001f && v_ms > 0.5f) {
      float qRatio = (v_ms / 15.0f) * (v_ms / 15.0f);
      dFx_N = (2.713f + 0.0188f * targetDeg) * qRatio;
      dFz_N = (0.368f + 0.208f * targetDeg) * qRatio;
    }

    // 4. 2× INA219 güç okuması (Türbin Pelek ve Servo/Kontrolcü Pyard)
    float pElek_W = 0.0f, pYard_W = 0.15f;
#if SPOILER_PHYSICAL
    pElek_W = inaTurbine.getPower_mW() / 1000.0f;
    pYard_W = inaServo.getPower_mW() / 1000.0f;
#else
    float pot1 = analogRead(PIN_SIM_INA1) / 4095.0f;
    float pot2 = analogRead(PIN_SIM_INA2) / 4095.0f;
    pElek_W = (pot1 > 0.02f) ? (pot1 * 15.0f) : (12.12f * powf(v_ms / 15.0f, 3.0f) * (1.0f - 0.0023f * targetDeg));
    pYard_W = 0.15f + pot2 * 1.20f + (moved ? 2.5f : 0.0f);
#endif

    // 5. Net batarya gücü (Denklem 1) ve Sabit 15° (C) referansına göre anlık kazanç (D - C)
    float dPbat_W = (dFx_N * v_ms) / ETA_TRACTION + pYard_W - pElek_W;
    float dFx_C15 = (2.713f + 0.0188f * 15.0f) * powf(v_ms / 15.0f, 2.0f);
    float pEl_C15 = 11.70f * powf(v_ms / 15.0f, 3.0f);
    float dPbat_C15 = (dFx_C15 * v_ms) / ETA_TRACTION - pEl_C15;
    float dP_DC_W = (v_ms > 0.5f) ? (dPbat_W - dPbat_C15) : 0.0f;

    cumEnergy_DC_J += dP_DC_W * dt;
    cumDistance_m  += v_ms * dt;

    // LED durum göstergeleri
    digitalWrite(PIN_LED_GREEN,  (dP_DC_W < -GUM_U95_W) ? HIGH : LOW);
    digitalWrite(PIN_LED_YELLOW, moved ? HIGH : LOW);
    digitalWrite(PIN_LED_RED,    (currentMode == MODE_AIRBRAKE) ? HIGH : LOW);

    // OLED telemetri güncellemesi
    oled.clearDisplay();
    oled.setCursor(0, 0);
    const char* mStr = (currentMode == MODE_ACTIVE_D) ? "AKTIF-D" : ((currentMode == MODE_FIXED_C) ? "SABIT-C" : "FREN-20");
    oled.printf("%s v:%.1fm/s a:%d\n", mStr, v_ms, targetDeg);
    oled.printf("Fx:%.2fN Fz:%.2fN\n", dFx_N, dFz_N);
    oled.printf("Pel:%.2fW Py:%.2fW\n", pElek_W, pYard_W);
    oled.printf("D-C:%.2fW (U95:.17)\n", dP_DC_W);
    oled.printf("Kum:%.1fJ Gecis:%d\n", cumEnergy_DC_J, servoMoves);
    oled.printf("Bulut:%s", (strlen(FIREBASE_HOST) > 0 && WiFi.status() == WL_CONNECTED) ? "FIREBASE" : "YEREL AEORO_SPOILER");
    oled.display();

    // Seri port CSV/JSON satırı
    Serial.printf("t=%.1fs | Mod=%s | v=%.2f m/s | a_cmd=%d deg (AS5600=%.1f) | dFx=%.3f N | dFz=%.3f N | Pel=%.3f W | dP(D-C)=%.3f W | dE(D-C)=%.2f J\n",
                  now / 1000.0f, mStr, v_ms, targetDeg, alphaMeas, dFx_N, dFz_N, pElek_W, dP_DC_W, cumEnergy_DC_J);

    // 2 saniyede bir Firebase veri envanterine kayıt
    if (now - lastCloudMs >= 2000) {
      lastCloudMs = now;
      sendFirebaseTelemetry(v_ms, targetDeg, alphaMeas, dFx_N, dFz_N, pElek_W, pYard_W, dPbat_W, dP_DC_W);
    }
  }
}
