class DovoServerNightly < Formula
  desc "Dovo Studio personal agent runtime and pairing CLI"
  homepage "https://github.com/dovocode/dovo-studio"
  version "0.0.9-nightly.1161"
  on_macos do
    depends_on arch: :arm64
    url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1161/Dovo-Server-Nightly-0.0.9-nightly.1161-macos-arm64.tar.gz"
      sha256 "8b8d4fa9a11139388d72e33f6f0572b03b0b1c2508abd1333c295356adbdf986"
  end
  on_linux do
    on_arm do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1161/Dovo-Server-Nightly-0.0.9-nightly.1161-linux-arm64.tar.gz"
      sha256 "31d412d07f7363c93a512bf56f4482f5c297012c1ceafcdf8535c3362b417049"
    end
    on_intel do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1161/Dovo-Server-Nightly-0.0.9-nightly.1161-linux-x64.tar.gz"
      sha256 "d9a4ce185af216c79c88428fe3402d2d0b1bed88f37251dc6c195fc48c67e3ed"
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
