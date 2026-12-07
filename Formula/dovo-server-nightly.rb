class DovoServerNightly < Formula
  desc "Dovo Studio personal agent runtime and pairing CLI"
  homepage "https://github.com/dovocode/dovo-studio"
  version "0.0.9-nightly.1192"
  on_macos do
    depends_on arch: :arm64
    url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1192/Dovo-Server-Nightly-0.0.9-nightly.1192-macos-arm64.tar.gz"
      sha256 "eba412ee3705184557a409d8a78efc6ae1fd695cb4ecb42e5a4e2c2625cc1f02"
  end
  on_linux do
    on_arm do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1192/Dovo-Server-Nightly-0.0.9-nightly.1192-linux-arm64.tar.gz"
      sha256 "9cf765258d7a2d10776e09e89d90afe1bcad29b7f5d86fe500315b1353ba02c6"
    end
    on_intel do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1192/Dovo-Server-Nightly-0.0.9-nightly.1192-linux-x64.tar.gz"
      sha256 "022919444f55649aaf5968b885fb5e1d075072dda5fa71b068f83e7c5a0568de"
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
