cask "dovo-studio-nightly" do
  version "0.0.9-nightly.1185"
  sha256 "118b0d49e8a9480964e5b1017d031f9060700e1c6efd10f189c8e0da79d9b5ae"
  url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1185/Dovo-Studio-Nightly-0.0.9-nightly.1185-arm64.zip"
  name "Dovo Studio (Nightly)"
  desc "Native workspace for coding agents and connected devices"
  homepage "https://github.com/dovocode/dovo-studio"
  depends_on arch: :arm64
  depends_on macos: ">= :ventura"
  auto_updates true
  app "Dovo Studio (Nightly).app"
end
