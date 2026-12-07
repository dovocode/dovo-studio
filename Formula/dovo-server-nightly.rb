class DovoServerNightly < Formula
  desc "Dovo Studio personal agent runtime and pairing CLI"
  homepage "https://github.com/dovocode/dovo-studio"
  version "0.0.9-nightly.1205"
  on_macos do
    depends_on arch: :arm64
    url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1205/Dovo-Server-Nightly-0.0.9-nightly.1205-macos-arm64.tar.gz"
      sha256 "80e49b66aba285840f40d5c249555bb73c0b7a1521f6e1ea5b9ba6c86b472d76"
  end
  on_linux do
    on_arm do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1205/Dovo-Server-Nightly-0.0.9-nightly.1205-linux-arm64.tar.gz"
      sha256 "2f78dd5a62ac76480005d36cafe1cd8df3f2649522e4e30ad11656a3a2e0ffd6"
    end
    on_intel do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1205/Dovo-Server-Nightly-0.0.9-nightly.1205-linux-x64.tar.gz"
      sha256 "43777407051aabefb33becd9a4e55f157e17cdb55bd81948cbf38a99c171cd6b"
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
