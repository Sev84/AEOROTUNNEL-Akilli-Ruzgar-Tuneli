#include <Arduino.h>
#include <Wire.h>
#include <WiFi.h>
#include <PubSubClient.h>
#include <HX711.h>
#include <Adafruit_BMP085.h>
#include <Adafruit_GFX.h>
#include <Adafruit_SSD1306.h>
#include <esp_arduino_version.h>
#include <cmath>
struct WindPI {
  float kp=0.12f, ki=0.08f, integral=0;
  void reset(){integral=0;}
  float update(float target,float measured,float dt,bool active){
    if(!active || !std::isfinite(target)||!std::isfinite(measured)||!std::isfinite(dt)||dt<=0||dt>0.5f){reset();return 0;}
    float e=target-measured;
    float candidate=integral+ki*e*dt;
    float raw=kp*e+candidate;
    if(!((raw>1 && e>0)||(raw<0 && e<0)))integral=candidate;
    float u=kp*e+integral;
    return u<0?0:u>1?1:u;
  }
};
inline float plantStep(float v,float u,float loss,float dt){
  // Teaching model ONLY. No identification against the physical tunnel.
  float equilibrium=10.0f*u-loss;if(equilibrium<0)equilibrium=0;
  return v+(equilibrium-v)*(1.0f-std::exp(-dt/1.5f));
}

// Never deploy this simulator sketch to an unverified fan installation.
constexpr bool ENABLE_MQTT=false;
constexpr char WIFI_SSID[]="Wokwi-GUEST";
constexpr char WIFI_PASSWORD[]="";
// Own broker/local gateway. No keys or report/student data in this package.
constexpr char MQTT_HOST[]="";
constexpr unsigned MQTT_PORT=1883;
constexpr char MQTT_USER[]="";
constexpr char MQTT_PASSWORD[]="";
constexpr char FIRMWARE_VERSION[]="aeoro-wind-sim-2026.1";
constexpr int SDA_PIN=21,SCL_PIN=22,HX_DT=32,HX_SCK=33;
constexpr int TARGET_PIN=34,LOSS_PIN=35,MANUAL_SPEED_PIN=36;
constexpr int RUN_BUTTON=25,STOP_BUTTON=26,MODE_BUTTON=27,FAULT_BUTTON=13;
constexpr int INPUT_SWITCH=14,PWM_LED=18,FAULT_LED=19;
constexpr int FOG_MODE_PIN=23; // Slide switch only, no actuator output.


HX711 loadcell;
Adafruit_BMP085 bmp;
Adafruit_SSD1306 oled(128,64,&Wire,-1);
WindPI controller;
bool running=false,piMode=true,fault=false,bmpOK=false,oledOK=false;
float speed=0,output=0,force=0,temperature=0,pressure=0;
uint32_t lastLoad=0,lastTick=0,sequence=0;
bool loadValid=false;
int previousInput=-1;
char session[32];
struct Packet {char json[768];};
QueueHandle_t mqttQueue;
uint32_t queueDrops=0;
struct Button {
 int pin; bool previous=HIGH; uint32_t changed=0;
 explicit Button(int p):pin(p){}
 bool pressed(uint32_t now){
  bool x=digitalRead(pin);
  if(x==previous)return false;
  if(now-changed<40)return false;
  previous=x;changed=now;return x==LOW;
 }
};
Button runBtn{RUN_BUTTON},modeBtn{MODE_BUTTON};
void pwm(float fraction){
 unsigned value=(unsigned)(255.0f*constrain(fraction,0.0f,1.0f));
#if ESP_ARDUINO_VERSION_MAJOR >= 3
 ledcWrite(PWM_LED,value);
#else
 ledcWrite(0,value);
#endif
}
void networkTask(void*){
 WiFiClient transport;PubSubClient mqtt(transport);
 mqtt.setServer(MQTT_HOST,MQTT_PORT);mqtt.setBufferSize(800);mqtt.setSocketTimeout(1);
 uint32_t attempted=0;char topic[96];snprintf(topic,sizeof(topic),"windlab/%s/telemetry",session);
 WiFi.mode(WIFI_STA);WiFi.begin(WIFI_SSID,WIFI_PASSWORD);
 for(;;){
  if(WiFi.status()==WL_CONNECTED){
   if(!mqtt.connected()&&millis()-attempted>=5000){
    attempted=millis();mqtt.connect(session,MQTT_USER,MQTT_PASSWORD);
   }
   if(mqtt.connected()){
    mqtt.loop();Packet p;
    if(xQueueReceive(mqttQueue,&p,0)==pdTRUE)mqtt.publish(topic,p.json,false);
   }
  }
  vTaskDelay(pdMS_TO_TICKS(20));
 }
}
void setup(){
 Serial.begin(115200);
 for(int pin:{RUN_BUTTON,STOP_BUTTON,MODE_BUTTON,FAULT_BUTTON,INPUT_SWITCH,FOG_MODE_PIN})pinMode(pin,INPUT_PULLUP);
 pinMode(FAULT_LED,OUTPUT);analogReadResolution(12);
#if ESP_ARDUINO_VERSION_MAJOR >= 3
 ledcAttach(PWM_LED,5000,8);
#else
 ledcSetup(0,5000,8);ledcAttachPin(PWM_LED,0);
#endif
 pwm(0);Wire.begin(SDA_PIN,SCL_PIN);Wire.setTimeOut(25);
 bmpOK=bmp.begin(BMP085_STANDARD,&Wire);
 oledOK=oled.begin(SSD1306_SWITCHCAPVCC,0x3C);
 loadcell.begin(HX_DT,HX_SCK);
 // Wokwi5kg model: 2100 raw units at5kg =>420 units/kg.
 // No auto-tare at boot: an applied simulation load must not disappear.
 loadcell.set_scale(420.0f);loadcell.set_offset(0);
 snprintf(session,sizeof(session),"sim-%06lx-%08lx",(unsigned long)(ESP.getEfuseMac()&0xffffff),(unsigned long)esp_random());
 mqttQueue=xQueueCreate(5,sizeof(Packet));
 if(ENABLE_MQTT && strlen(MQTT_HOST)>0 && mqttQueue)xTaskCreatePinnedToCore(networkTask,"mqtt",6144,nullptr,1,nullptr,0);
 Serial.println("AEORO WIND SIMULATION READY");
 lastTick=millis();
}
void loop(){
 uint32_t now=millis();
 int selectedInput=digitalRead(INPUT_SWITCH);
 if(previousInput>=0&&selectedInput!=previousInput){running=false;controller.reset();output=0;pwm(0);}
 previousInput=selectedInput;
 bool badInput=digitalRead(FAULT_BUTTON)==LOW;
 if(digitalRead(STOP_BUTTON)==LOW||badInput){running=false;fault=true;controller.reset();output=0;pwm(0);}
 if(modeBtn.pressed(now)&&!running){piMode=!piMode;controller.reset();}
 if(runBtn.pressed(now)&&digitalRead(STOP_BUTTON)==HIGH&&!badInput){
  running=!running;fault=false;controller.reset();if(!running){output=0;pwm(0);}
 }
 if(loadcell.is_ready()){
  force=loadcell.get_units(1)*9.80665f;lastLoad=now;loadValid=true;
 }
 if(now-lastLoad>1500)loadValid=false;
 if(now-lastTick<100){delay(1);return;}
 float dt=(now-lastTick)/1000.0f;lastTick=now;
 if(dt>0.5f){running=false;fault=true;controller.reset();output=0;}
 float target=analogRead(TARGET_PIN)*(8.0f/4095.0f);
 float loss=analogRead(LOSS_PIN)*(3.0f/4095.0f);
 bool plantInput=digitalRead(INPUT_SWITCH)==LOW;
 // Plant model runs only when selected. Manual pot is an independent input,
 // not a physical anemometer, and will not respond automatically to PWM.
 if(plantInput)speed=plantStep(speed,output,loss,dt);
 else speed=analogRead(MANUAL_SPEED_PIN)*(10.0f/4095.0f);
 if(running&&!fault)output=piMode?controller.update(target,speed,dt,true):0.50f;
 else {output=0;controller.reset();}
 pwm(output);digitalWrite(FAULT_LED,fault?HIGH:LOW);
 if(sequence%10==0 && bmpOK){temperature=bmp.readTemperature();pressure=bmp.readPressure();}
 const bool fogMarked = digitalRead(FOG_MODE_PIN)==LOW;
 Packet p;char forceText[24],tempText[24],pressureText[24];
 if(loadValid)snprintf(forceText,sizeof(forceText),"%.4f",force);else strcpy(forceText,"null");
 if(bmpOK){snprintf(tempText,sizeof(tempText),"%.2f",temperature);snprintf(pressureText,sizeof(pressureText),"%.0f",pressure);}else{strcpy(tempText,"null");strcpy(pressureText,"null");}
 snprintf(p.json,sizeof(p.json),
  "{\"kind\":\"SIMULATION\",\"session\":\"%s\",\"seq\":%lu,\"t_ms\":%lu,\"firmware\":\"%s\",\"mode\":\"%s\",\"input\":\"%s\",\"running\":%s,\"fault\":%s,\"fog_operator_on\":%s,\"image_source\":\"external\",\"target_mps\":%.3f,\"speed_mps\":%.3f,\"command\":%.4f,\"force_N\":%s,\"temp_C\":%s,\"pressure_Pa\":%s,\"reference_mps\":null,\"power_W\":null,\"energy_Wh\":null,\"queue_drops\":%lu}",
  session,(unsigned long)sequence,(unsigned long)now,FIRMWARE_VERSION,piMode?"PI":"FIXED",plantInput?"SOFTWARE_PLANT":"MANUAL_POT",running?"true":"false",fault?"true":"false",fogMarked?"true":"false",target,speed,output,forceText,tempText,pressureText,(unsigned long)queueDrops);
 Serial.println(p.json);
 if(sequence%10==0&&ENABLE_MQTT&&mqttQueue){if(xQueueSend(mqttQueue,&p,0)!=pdTRUE)queueDrops++;}
 if(oledOK&&sequence%2==0){
  oled.clearDisplay();oled.setTextSize(1);oled.setTextColor(SSD1306_WHITE);oled.setCursor(0,0);
  oled.println("AEORO WIND | SIM");oled.printf("%s %s\n",piMode?"PI":"FIXED",fault?"FAULT":running?"RUN":"STOP");
  oled.printf("Tgt:%.1f V:%.1f m/s\n",target,speed);oled.printf("PWM:%3.0f%%\n",output*100);
  oled.print("F:");oled.print(forceText);oled.println(" N");oled.println(plantInput?"SOFTWARE PLANT":"MANUAL SPEED POT");oled.printf("SIS ISARETI: %s",fogMarked?"ACIK":"KAPALI");oled.display();
 }
 sequence++;
}
