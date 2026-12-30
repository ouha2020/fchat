import { connection } from "next/server";
import { getPublicOperator } from "@/lib/publicOperator";
import Information, { type InformationCopy } from "../Information";

export const metadata = { title: "お問い合わせ · Family Chat" };

const copy: InformationCopy = {
  ja: {
    intro: "利用中のトラブルや個人情報について、ログインできない場合の手順もご案内します。最初の連絡には相談の種類と返信先だけをご記入ください。",
    sections: [
      ["削除を申請する", "ログイン中は「マイページ」→「プライバシーと安全」→「自分のデータを管理」→「データの削除を申請」と進みます。退出する前に申請してください。受付後、運営者がご本人と対象範囲を確認します。受付時点ではまだ削除されません。"],
      ["ログインできない・すでに退出した", "登録した方はログイン画面のパスワード再設定をお試しください。復旧できない、または家族を抜けた場合は、運営者にご相談ください。ニックネームだけで元のアカウントの情報をお渡しすることはできません。"],
      ["退出・削除・家族の解散の違い", "ログアウトはこの端末の利用を終了します。退出や保護者による同意の撤回で、そのメンバーはアクセスできなくなります。送信済みの内容や作成者のアカウントは残ります。データの写しは本人分に限り、削除とは別に確認します。作成者のアカウントを閉じても、別の管理者が自動的に作成者になることはありません。解散するか、管理を引き継げるかを先に確認します。共有内容とバックアップの取扱いは個別にご案内します。"],
      ["その他の相談・苦情", "開示やデータの写し、訂正、利用停止、アカウント削除、家族の解散、プライバシーに関する苦情もご相談ください。保護者からのご相談は代理権も確認します。他の人の非公開の情報は対象外です。"],
    ],
  },
  zh: {
    intro: "账号使用、数据处理和投诉都可以在这里了解办理方式，无法登录时也能查看。首次联系只需说明问题类型和安全的回复方式。",
    sections: [
      ["申请删除数据", "登录后进入「个人页」→「隐私与安全」→「管理我的数据」→「申请删除我的数据」。请先申请再退出。运营方需要核对本人身份和处理范围，提交申请时不会立即删除。"],
      ["无法登录或已经退出", "注册过邮箱的用户可以从登录页重置密码。无法恢复或已退出家庭时，请联系运营方。仅凭昵称无法取回原身份的资料。"],
      ["退出、删除与解散的区别", "退出登录只结束本机会话。离开家庭或监护人撤回同意会停止该成员的访问，已发送内容和创建者账号仍会保留。获取本人数据副本与删除需要分别核对。注销创建者账号不会自动把家庭转交给其他管理员，需要先确认能否交接或是否解散。共享内容和备份的处理范围会单独说明。"],
      ["其他咨询与投诉", "可以咨询查看或获取本人数据副本、更正、停止使用、账号注销、家庭解散和隐私投诉。监护人代为申请时会核对代理权限。无法代为获取他人的私密资料。"],
    ],
  },
  en: {
    intro: "You can read these instructions even if you cannot sign in. In your first message include only the type of issue and a safe way to reply.",
    sections: [
      ["Request deletion", "While signed in, go to My profile → Privacy and safety → Manage my data → Request deletion of my data. Submit before leaving. The operator reviews your identity and the scope of the request. Submission does not immediately erase data."],
      ["Locked out or already left", "If you registered an email address, try resetting your password from the login screen. Contact the operator if recovery fails or you have already left. A nickname alone cannot establish your right to previous account data."],
      ["Leaving, deletion and dissolution", "Signing out ends the session on this device. Leaving or withdrawal of guardian consent ends that membership’s access. Earlier messages and the creator’s account remain. A copy covers your own data and is reviewed separately from erasure. Closing the creator’s account does not automatically transfer ownership. First check whether a handover is possible or the family should be dissolved. Shared content and backups require separate review."],
      ["Other requests and complaints", "You can ask about access, a copy of your data, correction, restrictions, account closure, dissolving a family or a privacy complaint. Guardians acting on someone’s behalf must establish their authority. Requests exclude other members’ private information."],
    ],
  },
};

export default async function Page() {
  await connection();
  return <Information page="support" copy={copy} operator={getPublicOperator()} />;
}
