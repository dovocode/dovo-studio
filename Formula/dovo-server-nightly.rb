class DovoServerNightly < Formula
  desc "Dovo Studio personal agent runtime and pairing CLI"
  homepage "https://github.com/dovocode/dovo-studio"
  version "0.0.9-nightly.1145"
  on_macos do
    depends_on arch: :arm64
    url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1145/Dovo-Server-Nightly-0.0.9-nightly.1145-macos-arm64.tar.gz"
      sha256 "7d55554d0e6194162750d7f70c0b76c1075db7eb0891cac020fbb2f7278c6cd4"
  end
  on_linux do
    on_arm do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1145/Dovo-Server-Nightly-0.0.9-nightly.1145-linux-arm64.tar.gz"
      sha256 "4787c2ee89c2e87a1649f0cfb9ae9fe7e22cf96340fc37d612f7ab9e652e8dd8"
    end
    on_intel do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1145/Dovo-Server-Nightly-0.0.9-nightly.1145-linux-x64.tar.gz"
      sha256 "ed034c8a51a90f2602b064edf57a1528d8c10997b954c99a79059ab67c9cfb63"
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
