import { connection } from "next/server";
import { getPublicOperator } from "@/lib/publicOperator";
import Information, { type InformationCopy } from "../Information";

export const metadata = { title: "プライバシーポリシー · Family Chat" };

const copy: InformationCopy = {
  ja: {
    intro: "家族の中でも、見せたい相手は内容によって変わります。送信前に宛先を、メモや予定を保存する前に公開範囲を確認してください。",
    sections: [
      ["登録・参加に使う情報", "運営者は招待、ログイン、アカウントの復旧に作成者のメールアドレスと認証情報を使います。家族のメンバーは、メール登録なしで参加できます。参加と権限の管理には、家族名、ニックネーム、呼び名、端末の識別情報、年齢区分、保護者の確認や撤回の記録を使います。"],
      ["写真や会話を見ることができる人", "メッセージ、写真、録音、メモ、予定やコメントを保存し、公開範囲に応じて表示します。内緒話は送った人と送信先、非公開の予定は作成者と担当者だけが見られます。家族の管理者や保護者というだけで、他の人の内緒話を見ることはできません。"],
      ["位置情報と通知", "現在地は自分で共有するときに取得し、送るとメッセージに残ります。常時追跡はしません。Google マップを開くと、その地点が Google に送信されます。通知を有効にすると、通知先、端末の利用状態や配信結果を通知の送信と重複防止に使います。ロック画面でも通知が見えることがあります。"],
      ["この端末に残るもの", "表示を速くするため、ログイン状態やメッセージ・画像の一部を端末に保存します。表示言語は端末の設定に従います。共用端末では使い終わったらログアウトしてください。相手が保存した写真や、すでに届いた通知は回収できません。"],
      ["運営に使う外部サービス", "Web 配信には Vercel、認証とデータ・ファイルの保存には Supabase、家族コードのメールには Resend、通知には端末のプッシュ配信事業者を利用します。障害対応や不正利用防止のためにアクセス・操作記録を扱います。処理を行う国や地域、保護措置の詳細は確認中です。"],
      ["保存と削除", "ログアウトや家族からの退出だけでは、以前に送った内容やアカウントは消えません。削除の申請は本人確認のうえ、共有データや他の人の権利を考慮して個別に対応します。データ別の保存期間とバックアップからの消去時期は確認中です。"],
      ["ご自身の情報について", "開示、訂正、利用停止、削除や苦情の窓口と申請方法は「お問い合わせ」にあります。保護者が代理で相談する場合も、ご本人との関係を確認します。"],
    ],
  },
  zh: {
    intro: "同一家庭里的内容也有不同的可见范围。发消息前请查看收件人，保存便签和日程前请确认谁能看到。",
    sections: [
      ["注册与加入", "运营方使用创建者的邮箱和认证信息处理邀请、登录与账号找回。普通家人无需注册邮箱。我们用家庭名、昵称、称呼、设备标识、年龄段、监护确认和撤回记录管理加入与访问权限。"],
      ["谁能看到照片和聊天", "我们保存消息、照片、录音、便签、日程与评论，按可见范围展示。悄悄话仅发送人和收件人可见，私人日程只对创建人和负责人可见。家庭管理员或监护人的身份不会额外开放他人的悄悄话。"],
      ["位置与通知", "主动分享时才获取当前位置，发送后地点会留在消息里。应用不会持续追踪。打开 Google 地图会将该地点发送给 Google。开启通知后，我们用推送订阅、设备使用状态和投递结果发送提醒、减少重复。锁屏时也可能显示通知。"],
      ["这台设备会留下什么", "设备会保存登录状态和部分消息与图片，方便快速显示。界面语言跟随设备设置。共用设备用完请退出登录。已被其他人保存的照片和已送达的通知无法收回。"],
      ["外部服务", "Vercel 提供网页服务，Supabase 处理认证、数据与文件存储，Resend 发送家庭代码邮件，设备的推送服务商投递通知。我们使用访问与操作记录排查故障、防止滥用。数据处理地区和保护措施的细节仍在核实。"],
      ["保存与删除", "退出登录或离开家庭不会删除账号或以前发送的内容。收到删除申请后，运营方核实身份，结合共享内容和他人权益逐项处理。各类数据的保存期限和备份清除时间仍在核实。"],
      ["关于你的信息", "查看、更正、停止使用、删除个人信息或投诉，请看「联系与数据申请」。监护人代为办理时也需要核实监护关系。"],
    ],
  },
  en: {
    intro: "Check who will receive a message before sending. Review the audience before saving a note or calendar event.",
    sections: [
      ["Joining a family", "We use the creator’s email and authentication information for invitations, sign-in and recovery. Members can join without an email account. We use family names, nicknames, roles, device identifiers, age bands and records of guardian approval or withdrawal to manage membership and access."],
      ["Who can see your content", "We store messages, photos, recordings, notes, events and comments and display them based on their audience. Only the sender and recipient see a whisper. Only the creator and assignee see a private event. A family administrator or guardian gets no additional access to other members’ whispers."],
      ["Locations and notifications", "We request your location when you choose to share it. Sent locations stay in messages. There is no continuous tracking. Opening Google Maps sends the selected location to Google. For notifications we use push subscriptions, device activity and delivery results to send alerts and avoid duplicates. Alerts may appear on your lock screen."],
      ["On this device", "Your sign-in status and some messages and images are stored locally for quick access. The app follows your device language. Sign out after using a shared device. We cannot recall photos others saved or notifications already delivered."],
      ["Service providers", "Vercel serves the app. Supabase handles authentication, data and files. Resend delivers family codes, and device push services deliver alerts. Access and activity logs help us resolve problems and prevent abuse. Processing locations and safeguards are under review."],
      ["Retention and deletion", "Signing out or leaving a family does not delete your account or past messages. We verify identity and review deletion requests individually, considering shared content and others’ rights. Retention periods by data type and backup deletion schedules are under review."],
      ["Your information", "See Contact & data requests for access, correction, restriction, deletion and complaints. When a guardian acts on someone’s behalf we also check their relationship."],
    ],
  },
};

export default async function Page() {
  await connection();
  return <Information page="privacy" copy={copy} operator={getPublicOperator()} />;
}
