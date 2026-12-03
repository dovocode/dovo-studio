class DovoServerNightly < Formula
  desc "Dovo Studio personal agent runtime and pairing CLI"
  homepage "https://github.com/dovocode/dovo-studio"
  version "0.0.9-nightly.1158"
  on_macos do
    depends_on arch: :arm64
    url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1158/Dovo-Server-Nightly-0.0.9-nightly.1158-macos-arm64.tar.gz"
      sha256 "dd143cbc815954eb9914a7181cd0815d2417d9a87803dca59c18fdd11c374855"
  end
  on_linux do
    on_arm do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1158/Dovo-Server-Nightly-0.0.9-nightly.1158-linux-arm64.tar.gz"
      sha256 "9304ef88e71a7a89e9918a4ae4d167a4af3544bf24ccef77f7cf7e76780f9c9e"
    end
    on_intel do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1158/Dovo-Server-Nightly-0.0.9-nightly.1158-linux-x64.tar.gz"
      sha256 "8853696a0bb4efd7a602cf2fc2880a4c7255436c6b2c142590509088add72430"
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
