class DovoServerNightly < Formula
  desc "Dovo Studio personal agent runtime and pairing CLI"
  homepage "https://github.com/dovocode/dovo-studio"
  version "0.0.9-nightly.1237"
  on_macos do
    depends_on arch: :arm64
    url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1237/Dovo-Server-Nightly-0.0.9-nightly.1237-macos-arm64.tar.gz"
      sha256 "63e002bbeb9a6d9b1fde920042a5e2b32451658a76312585de3e2e3368857979"
  end
  on_linux do
    on_arm do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1237/Dovo-Server-Nightly-0.0.9-nightly.1237-linux-arm64.tar.gz"
      sha256 "4c4d3320b0afbf74d65f65d0f39c4adb3022457f31cdb1c76ae5018945a5d5e4"
    end
    on_intel do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1237/Dovo-Server-Nightly-0.0.9-nightly.1237-linux-x64.tar.gz"
      sha256 "b699b0f2e8ca370a0089971e151483247928f5d9e714b8adc9ef77008016842d"
    end
  end
  def install
    libexec.install Dir["*"]
    bin.install_symlink libexec/"bin/dovo-server-nightly"
  end
  def caveats
    <<~EOS
      Configure: dovo-server-nightly setup
      Start:     dovo-server-nightly start
      Pair:      dovo-server-nightly pair
      Finish active work and stop before upgrading, then start again.
      Data is stored in ~/.dovo by default and is never removed by uninstall.
      This formula does not register an automatic login service.
    EOS
  end
  test do
    assert_match "Usage:", shell_output("#{bin}/dovo-server-nightly --help")
  end
end
