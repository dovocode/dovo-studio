cask "dovo-studio-nightly" do
  version "0.0.9-nightly.1304"
  sha256 "71f3eec0f06967f8d78bf0a73a6d14ec21ae40a586240ec9f56cdbdc1799e976"
  url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1304/Dovo-Studio-Nightly-0.0.9-nightly.1304-arm64.zip"
  name "Dovo Studio (Nightly)"
  desc "Native workspace for coding agents and connected devices"
  homepage "https://github.com/dovocode/dovo-studio"
  depends_on arch: :arm64
  depends_on macos: ">= :ventura"
  auto_updates true
  app "Dovo Studio (Nightly).app"
end
