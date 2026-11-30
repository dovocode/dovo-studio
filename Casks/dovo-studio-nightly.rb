cask "dovo-studio-nightly" do
  version "0.0.9-nightly.1142"
  sha256 "18322fa41888167e283118c6ecdae5c45b3a90a6bbff3e7e9407931c3b215879"
  url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1142/Dovo-Studio-Nightly-0.0.9-nightly.1142-arm64.zip"
  name "Dovo Studio (Nightly)"
  desc "Native workspace for coding agents and connected devices"
  homepage "https://github.com/dovocode/dovo-studio"
  depends_on arch: :arm64
  depends_on macos: ">= :ventura"
  auto_updates true
  app "Dovo Studio (Nightly).app"
end
