cask "dovo-studio-nightly" do
  version "0.0.9-nightly.1312"
  sha256 "bfd8f3cb1a4f742b0966d93ec3c0b108aa8377cb366a5bc069e309cc7a10ebc0"
  url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1312/Dovo-Studio-Nightly-0.0.9-nightly.1312-arm64.zip"
  name "Dovo Studio (Nightly)"
  desc "Native workspace for coding agents and connected devices"
  homepage "https://github.com/dovocode/dovo-studio"
  depends_on arch: :arm64
  depends_on macos: ">= :ventura"
  auto_updates true
  app "Dovo Studio (Nightly).app"
end
