<p align="center"><img src="icon.svg" width="72" alt=""></p>
<h1 align="center">PiP Corner</h1>
<p align="center">Перемещайте видео в свободный угол экрана, не прерывая набор текста.</p>
<p align="center"><a href="https://github.com/dlc4sacchi/pip-corner/releases/latest/download/pip-corner%40dlc4sacchi.github.io.shell-extension.zip"><b>Скачать для GNOME 49–51</b></a> · <a href="https://raw.githubusercontent.com/dlc4sacchi/pip-corner/main/docs/walkthrough.mp4">Скачать видео (MP4, 19 с)</a> · <a href="README.md">English</a></p>

![Прокрутка с зажатой клавишей Super перемещает окно с парусником, пропуская угол с маяком.](docs/corners.gif)

## Установка

[Скачайте ZIP](https://github.com/dlc4sacchi/pip-corner/releases/latest/download/pip-corner%40dlc4sacchi.github.io.shell-extension.zip) и выполните команду в папке загрузок. Для обновления используйте ту же команду.

```sh
gnome-extensions install --force pip-corner@dlc4sacchi.github.io.shell-extension.zip
```

Выйдите из сеанса и войдите снова. В приложении **Расширения** отключите другие расширения для PiP и включите **PiP Corner**.

## Управление

Включите режим «Картинка в картинке» в браузере и наведите указатель на видео.

- **Super + прокрутка вниз** перемещает окно по часовой стрелке, **вверх** — в обратную сторону. На тачпаде проведите двумя пальцами.
- **Перетащите окно и отпустите**. Ближайший свободный угол станет начальным. Прокрутка этот выбор не меняет.
- **Откройте второе окно PiP**. Оно займёт следующий свободный угол на том же мониторе.

Для прокрутки без Super на Wayland есть [дополнительный модуль на C](docs/plain-scroll.md). В ZIP он не входит.

## Настройки

Откройте настройки **PiP Corner** в приложении **Расширения**. В разделе **PiP в браузере** можно задать начальную ширину, запомнить последний размер и изменить радиус скругления углов.

Чтобы подключить видеоплеер, выберите **Автоматический PiP → Добавить приложение** и уменьшите окно. По умолчанию оно войдёт в PiP, когда его ширина и высота не превышают 35% рабочей области экрана. Чтобы выйти из PiP, увеличьте ширину или высоту окна так, чтобы она превысила 40% рабочей области.

[Подробное руководство на английском](docs/guide.md) · [Сборка и тесты](CONTRIBUTING.md) · [Версии](https://github.com/dlc4sacchi/pip-corner/releases)

## Авторы

PiP Corner развивается как самостоятельный проект на основе [Auto PiP Manager](https://github.com/EvilX/nextpinp) (Leonid Nasedkin). В репозитории сохранена история [PiP on Top](https://github.com/Rafostar/gnome-shell-extension-pip-on-top) (Rafał Dzięgiel). [GPLv3](LICENSE)
