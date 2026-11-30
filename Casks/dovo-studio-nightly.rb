cask "dovo-studio-nightly" do
  version "0.0.9-nightly.1141"
  sha256 "80a70d22de5e008eb26602254b3c092eb05f30bff02447f75b6766eb43dda271"
  url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1141/Dovo-Studio-Nightly-0.0.9-nightly.1141-arm64.zip"
  name "Dovo Studio (Nightly)"
  desc "Native workspace for coding agents and connected devices"
  homepage "https://github.com/dovocode/dovo-studio"
  depends_on arch: :arm64
  depends_on macos: ">= :ventura"
  auto_updates true
  app "Dovo Studio (Nightly).app"
end
