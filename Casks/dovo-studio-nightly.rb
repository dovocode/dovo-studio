cask "dovo-studio-nightly" do
  version "0.0.9-nightly.1526"
  sha256 "631715d262b933a2277b42e1f33c4d5e0cd9dfd7e1c901d72d709455e0b78a10"
  url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1526/Dovo-Studio-Nightly-0.0.9-nightly.1526-arm64.zip"
  name "Dovo Studio (Nightly)"
  desc "Native workspace for coding agents and connected devices"
  homepage "https://github.com/dovocode/dovo-studio"
  depends_on arch: :arm64
  depends_on macos: ">= :ventura"
  auto_updates true
  app "Dovo Studio (Nightly).app"
end
