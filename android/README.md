# InLife для Android

APK запускает https://inlife-notes.vercel.app/ в системном Android WebView.
Изменения веб-версии доступны при следующем запуске. Если сайт недоступен или на нём ещё более ранняя версия InLife, APK открывает встроенную сборку с тем же адресом и локальным хранилищем.

Поддерживаются Android 8 и новее. Используется актуальный Android System WebView.

Для сборки нужны PowerShell 7, JDK, Android SDK Platform 35 и Build Tools 35.0.0. Сначала соберите веб-версию в dist.

```powershell
./build.ps1 -BuildTools "$env:ANDROID_HOME/build-tools/35.0.0" -Platform "$env:ANDROID_HOME/platforms/android-35"
```

Для обновления самой оболочки увеличьте `versionCode` в манифесте и подпишите APK тем же ключом. Скрипт хранит ключ и пароль Windows DPAPI в `%LOCALAPPDATA%/InLife/AndroidSigning`. Ключ не входит в исходники и APK.

Начиная с версии приложения InLife 0.2.20 кнопка «Обновить» скачивает подписанный APK из релиза GitHub и открывает окно установки Android. При первой установке из InLife Android может попросить разрешение для этого источника. Следующие релизы должны содержать файл `InLife-Android.apk`, подписанный тем же ключом.
