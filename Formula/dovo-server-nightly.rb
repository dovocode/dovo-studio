class DovoServerNightly < Formula
  desc "Dovo Studio personal agent runtime and pairing CLI"
  homepage "https://github.com/dovocode/dovo-studio"
  version "0.0.9-nightly.1168"
  on_macos do
    depends_on arch: :arm64
    url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1168/Dovo-Server-Nightly-0.0.9-nightly.1168-macos-arm64.tar.gz"
      sha256 "a1d49d546c4b57134b3f9a0e4288e37cf81a84593fc8621530fe0bb05ca6b03c"
  end
  on_linux do
    on_arm do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1168/Dovo-Server-Nightly-0.0.9-nightly.1168-linux-arm64.tar.gz"
      sha256 "580e5f3bdb0490bdfc4e404dac00114b1a037fd958bc810cf234035693ec9511"
    end
    on_intel do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1168/Dovo-Server-Nightly-0.0.9-nightly.1168-linux-x64.tar.gz"
      sha256 "83ea11adc1e1e984f548a1488eb432aee5e83ed9d17038cd6cd5c215f08fdacb"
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
