cask "dovo-studio-nightly" do
  version "0.0.9-nightly.1216"
  sha256 "074141d2434d553aab9796a3bced7196a15f79659f282d0a88726c09bec18c76"
  url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1216/Dovo-Studio-Nightly-0.0.9-nightly.1216-arm64.zip"
  name "Dovo Studio (Nightly)"
  desc "Native workspace for coding agents and connected devices"
  homepage "https://github.com/dovocode/dovo-studio"
  depends_on arch: :arm64
  depends_on macos: ">= :ventura"
  auto_updates true
  app "Dovo Studio (Nightly).app"
end
