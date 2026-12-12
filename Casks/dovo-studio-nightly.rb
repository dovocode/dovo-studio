cask "dovo-studio-nightly" do
  version "0.0.9-nightly.1284"
  sha256 "fea5a8fc4867fd4fe2c2b27ae56d89c040ead042d70517433b71862ca1af947c"
  url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1284/Dovo-Studio-Nightly-0.0.9-nightly.1284-arm64.zip"
  name "Dovo Studio (Nightly)"
  desc "Native workspace for coding agents and connected devices"
  homepage "https://github.com/dovocode/dovo-studio"
  depends_on arch: :arm64
  depends_on macos: ">= :ventura"
  auto_updates true
  app "Dovo Studio (Nightly).app"
end
