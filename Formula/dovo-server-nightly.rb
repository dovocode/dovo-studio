class DovoServerNightly < Formula
  desc "Dovo Studio personal agent runtime and pairing CLI"
  homepage "https://github.com/dovocode/dovo-studio"
  version "0.0.9-nightly.1199"
  on_macos do
    depends_on arch: :arm64
    url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1199/Dovo-Server-Nightly-0.0.9-nightly.1199-macos-arm64.tar.gz"
      sha256 "ef776a3c26887b5e2e490dce2924fab10794566462c399ac73dfc8d43a4054a4"
  end
  on_linux do
    on_arm do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1199/Dovo-Server-Nightly-0.0.9-nightly.1199-linux-arm64.tar.gz"
      sha256 "417d77ea560ba2ff0d2e8b859623da38d76564da970bcd71d5e8dbe12f905a06"
    end
    on_intel do
      url "https://github.com/dovocode/dovo-studio/releases/download/v0.0.9-nightly.1199/Dovo-Server-Nightly-0.0.9-nightly.1199-linux-x64.tar.gz"
      sha256 "e1b2513899aba26f8641dd2551a70d012843f244d552292e87575ed58d674109"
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
