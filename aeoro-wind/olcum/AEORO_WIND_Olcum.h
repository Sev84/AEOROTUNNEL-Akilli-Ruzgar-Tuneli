#pragma once

#include <Arduino.h>
#include <esp_timer.h>
#include <cmath>
#include <cstdio>
#include <cstring>

namespace AeoroWind {

struct Deneme {
  const char* oturum;
  const char* model;
  uint32_t denemeNo;
  double yerlesimAcisiDerece;  // Bilinmiyorsa NAN.
  const char* eksen;
};

struct Okuma {
  double kuvvetN = NAN;
  double mutlakBasincPa = NAN;
  bool yukGecerli = false;
  bool daraDogrulandi = false;
  bool yukOlcegiDogrulandi = false;
  bool basincGecerli = false;
  bool basincKalibrasyonuDogrulandi = false;
};

inline uint64_t cihazZamaniMs() {
  return static_cast<uint64_t>(esp_timer_get_time()) / 1000;
}

namespace ayrinti {

// Önce tam bir satır oluşturulur. Taşan veya geçersiz kayıt hedefe yazılmaz.
class JsonSatiri {
 public:
  void metin(const char* s) { ekle(s, std::strlen(s)); }

  void alinti(const char* s) {
    if (!s) { metin("null"); return; }
    metin("\"");
    for (const char* p = s; *p && uygun; ++p) {
      unsigned char c = static_cast<unsigned char>(*p);
      if (c == '"' || c == '\\') {
        metin("\\");
        ekle(p, 1);
      } else if (c < 32) {
        char k[7];
        std::snprintf(k, sizeof(k), "\\u%04x", static_cast<unsigned>(c));
        metin(k);
      } else {
        ekle(p, 1);
      }
    }
    metin("\"");
  }

  void sayi(double v) {
    if (!std::isfinite(v)) { metin("null"); return; }
    char k[32];
    std::snprintf(k, sizeof(k), "%.12g", v);
    metin(k);
  }

  void tamSayi(uint64_t v) {
    char k[24];
    std::snprintf(k, sizeof(k), "%llu", static_cast<unsigned long long>(v));
    metin(k);
  }

  bool yaz(Print& hedef) const {
    return uygun && hedef.write(reinterpret_cast<const uint8_t*>(veri), uzunluk) == uzunluk;
  }

 private:
  void ekle(const char* s, size_t n) {
    if (!uygun || n > sizeof(veri) - uzunluk) { uygun = false; return; }
    std::memcpy(veri + uzunluk, s, n);
    uzunluk += n;
  }
  char veri[768];
  size_t uzunluk = 0;
  bool uygun = true;
};

}  // namespace ayrinti

// USB seri, açık SD dosyası veya Print türevi başka bir yerel hedef.
inline bool fizikselKayitYaz(Print& hedef, const Deneme& deney, uint64_t tMs,
                              const Okuma& okuma, const char* zamanIsareti = nullptr) {
  if (!deney.oturum || !*deney.oturum || !deney.model || !*deney.model ||
      !deney.eksen || !*deney.eksen || deney.denemeNo == 0) return false;
  ayrinti::JsonSatiri satir;
  satir.metin("{\"kind\":\"PHYSICAL\",\"session\":"); satir.alinti(deney.oturum);
  satir.metin(",\"model_kodu_adi\":"); satir.alinti(deney.model);
  satir.metin(",\"deneme_no\":"); satir.tamSayi(deney.denemeNo);
  satir.metin(",\"yerlesim_acisi_derece\":"); satir.sayi(deney.yerlesimAcisiDerece);
  satir.metin(",\"eksen\":"); satir.alinti(deney.eksen);
  satir.metin(",\"t_ms\":"); satir.tamSayi(tMs);
  satir.metin(",\"force_N\":");
  satir.sayi(okuma.yukGecerli && okuma.daraDogrulandi && okuma.yukOlcegiDogrulandi
             ? okuma.kuvvetN : NAN);
  satir.metin(",\"pressure_Pa\":");
  satir.sayi(okuma.basincGecerli && okuma.basincKalibrasyonuDogrulandi && okuma.mutlakBasincPa > 0
             ? okuma.mutlakBasincPa : NAN);
  satir.metin(",\"zaman_isareti\":"); satir.alinti(zamanIsareti);
  satir.metin("}\n");
  return satir.yaz(hedef);
}

}  // namespace AeoroWind
