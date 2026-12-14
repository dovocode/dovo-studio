cask "dovo-studio-nightly" do
  version "0.0.9-nightly.1298"
  sha256 "0ec19ae4d7c240cc41f8dcdb1f26ea78ea33927538b6c7c524d03d4297f49337"
  url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1298/Dovo-Studio-Nightly-0.0.9-nightly.1298-arm64.zip"
  name "Dovo Studio (Nightly)"
  desc "Native workspace for coding agents and connected devices"
  homepage "https://github.com/dovocode/dovo-studio"
  depends_on arch: :arm64
  depends_on macos: ">= :ventura"
  auto_updates true
  app "Dovo Studio (Nightly).app"
end
