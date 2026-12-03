# Home Assistant

Grev Home controls lights, plugs, heating, blinds, scenes and more through Home Assistant, which runs on a home server
on the same network.

## On a ZimaOS server

1. In the ZimaOS App Store, install **Home Assistant**.
2. On a phone or computer, open `http://<the server's address>:8123` and create your account. The first account is an
   admin, which Grev Home needs to add missing lists.
3. Add your devices there (Settings → Devices & services).
4. On the screen: Settings → Smart home. Enter the server's address (`:8123` is added for you), then that username and
   password. The password isn't kept. An account with two-step sign-in needs an access token instead (in Home
   Assistant: your profile → Security → Long-lived access tokens).

## Lists

Shared lists are kept the same in both, within about 20 seconds; private lists stay on the screen. They pair up by
name ("Shopping" with Home Assistant's "Shopping List"), and a list Home Assistant doesn't have is made there once, with
its Local to-do. So they can be used from the Home Assistant phone app, and by speaking to Home Assistant.

On the device: `SmartHomeService` (sign-in, devices) and `ListSync` in the GrevOS Agent.
